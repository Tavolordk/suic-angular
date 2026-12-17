import { HttpErrorResponse } from '@angular/common/http';
import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { Subscription, finalize } from 'rxjs';
import { AuthService } from '../../../core/auth/auth.service';
import { PersonReportApiService } from '../../../core/infrastructure/search-api/person-report-api.service';
import { PersonReportStatusResponse } from '../../../core/infrastructure/search-api/person-report-api.models';
import { SearchHistoryService } from './search-history.service';

@Injectable({ providedIn: 'root' })
export class ReportQueue {
  private readonly auth = inject(AuthService);
  private readonly api = inject(PersonReportApiService);
  private readonly history = inject(SearchHistoryService);
  private readonly items = signal<ReportJob[]>([]);
  private readonly owner = computed(() => {
    const session = this.auth.session();
    return session ? JSON.stringify([session.usuario, session.sid]) : null;
  });
  readonly jobs = computed(() => this.items().filter(job => job.owner === this.owner()));
  readonly open = signal(false);

  constructor() {
    effect(() => {
      const owner = this.owner();
      untracked(() => {
        for (const job of this.items()) {
          if (job.owner !== owner) this.remove(job);
        }
      });
    });
  }

  start(id: string): void {
    const owner = this.owner();
    if (!owner || !id) return;
    let job = this.jobs().find(item => item.searchId === id);
    if (!job) {
      job = new ReportJob(id, owner, this.api, this.auth, this.history);
      this.items.set([job, ...this.items()]);
    }
    this.open.set(true);
    job.requestPersonReport();
  }

  remove(job: ReportJob): void {
    job.dispose();
    this.items.update(items => items.filter(item => item !== job));
    if (!this.items().length) this.open.set(false);
  }
}

export class ReportJob {
  constructor(
    readonly searchId: string,
    readonly owner: string,
    private readonly personReportApi: PersonReportApiService,
    private readonly authService: AuthService,
    private readonly searchHistory: SearchHistoryService
  ) {}

  readonly paused = signal(false);
  readonly terminal = computed(() => ['Expired', 'Failed', 'Cancelled', 'Canceled'].includes(this.personReportStatus() || ''));
  readonly title = computed(() => this.personReportFileName() || 'Búsqueda · ' + this.searchId.slice(0, 8));
  private ownsSession(): boolean {
    const session = this.authService.session();
    return !!session && this.owner === JSON.stringify([session.usuario, session.sid]);
  }

  pause(): void {
    this.clearPersonReportPollTimer();
    this.personReportStatusSub?.unsubscribe();
    this.isPollingPersonReport.set(false);
    this.paused.set(true);
    this.personReportNotice.set('Seguimiento detenido. La generación continúa en el servidor.');
  }

  private extractErrorMessage(error: unknown): string {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 401) return 'No se pudo validar el acceso al PDF. Vuelve a consultar el estado.';
      if (error.status === 403) return 'No tienes permiso para acceder al reporte.';
      if (error.status === 410) return 'El acceso al reporte venció.';
      return 'No se pudo conectar con el servicio de reportes. Intenta de nuevo.';
    }
    return error instanceof Error ? error.message : 'No se pudo consultar el reporte.';
  }

  readonly reportError = signal<string | null>(null);
  readonly isRequestingPersonReport = signal(false);
  readonly isPollingPersonReport = signal(false);
  readonly isDownloadingPersonReport = signal(false);
  readonly reportJobId = signal<string | null>(null);
  readonly personReportStatus = signal<string | null>(null);
  readonly personReportNotice = signal<string | null>(null);
  readonly personReportProgress = signal<number | null>(null);
  readonly personReportFileName = signal<string | null>(null);
  readonly personReportFileAvailable = signal(false);
  readonly personReportAccessExpiresAtUtc = signal<string | null>(null);
  readonly personReportFileExpiresAtUtc = signal<string | null>(null);
  readonly personReportStatusLabel = computed(() => ({
    Queued: 'En cola', Accepted: 'Aceptado', Delivering: 'Enviando',
    RetryScheduled: 'Reintento programado', Processing: 'Procesando',
    Completed: 'Completado', Cancelled: 'Cancelado', Canceled: 'Cancelado', Failed: 'Fallido', Expired: 'Vencido'
  } as Record<string, string>)[this.personReportStatus() || ''] || this.personReportStatus() || 'Solicitado');
  private personReportPollTimer?: ReturnType<typeof setTimeout>;
  private personReportRequestSub?: Subscription;
  private personReportStatusSub?: Subscription;
  private personReportDownloadSub?: Subscription;
  private personReportPolls = 0;
  private personReportTransientErrors = 0;
  /** Inicia sólo una orden REP-02 por interacción del usuario; el 202 no equivale a PDF listo. */
  requestPersonReport(): void {
    const id = this.searchId;
    if (!this.ownsSession() || !id ||
        this.isRequestingPersonReport() || this.isPollingPersonReport() || this.personReportFileAvailable() ||
        this.isDownloadingPersonReport()) return;

    // Si ya existe el trabajo, nunca repetir POST sólo para averiguar su estado.
    if (this.reportJobId()) {
      this.resumePersonReportStatus();
      return;
    }

    this.reportError.set(null);
    this.personReportNotice.set(null);
    this.isRequestingPersonReport.set(true);
    this.personReportRequestSub = this.personReportApi.requestReport(id)
      .pipe(finalize(() => this.isRequestingPersonReport.set(false)))
      .subscribe({
        next: receipt => {
          if (!this.ownsSession()) return;
          if (!receipt.reportJobId?.trim()) {
            this.reportError.set('El Motor no devolvió el identificador del trabajo de reporte.');
            return;
          }
          this.reportJobId.set(receipt.reportJobId);
          this.personReportStatus.set(receipt.status?.trim() || 'Queued');
          this.personReportNotice.set(receipt.reused
            ? 'Se reutilizó una solicitud anterior. Consultando el estado del PDF.'
            : 'Reporte solicitado. El Motor está preparando el archivo completo.');
          this.resumePersonReportStatus();
        },
        error: error => {
          if (this.ownsSession()) {
            this.reportError.set(this.personReportRequestError(error));
          }
        }
      });
  }

  /** REP-03: consulta secuencial con espera, sin solicitudes simultáneas. */
  resumePersonReportStatus(): void {
    const jobId = this.reportJobId();
    if (!this.ownsSession() || !jobId || this.terminal() || this.isPollingPersonReport()) return;
    this.reportError.set(null);
    this.personReportPolls = 0;
    this.personReportTransientErrors = 0;
    this.paused.set(false);
    this.isPollingPersonReport.set(true);
    this.checkPersonReportStatus(jobId);
  }

  private checkPersonReportStatus(jobId: string): void {
    if (!this.ownsSession() || this.reportJobId() !== jobId) return;
    if (this.authService.sessionPromptVisible()) {
      this.pausePersonReportPolling('Confirma tu sesión y reanuda la consulta del reporte.');
      return;
    }
    if (this.personReportPolls >= 120) {
      this.pausePersonReportPolling('La generación está tardando más de lo esperado. Puedes consultar el estado sin solicitar otro reporte.');
      return;
    }
    if (this.personReportAccessExpiresAtUtc()) {
      const expiry = Date.parse(this.personReportAccessExpiresAtUtc()!);
      if (Number.isFinite(expiry) && expiry <= this.serverNow()) {
        this.personReportStatus.set('Expired');
        this.pausePersonReportPolling('El acceso al trabajo PDF ha vencido.');
        return;
      }
    }
    this.personReportPolls++;
    this.personReportStatusSub = this.personReportApi.getStatus(jobId).subscribe({
      next: data => {
        if (!this.ownsSession() || this.reportJobId() !== jobId) return;
        if (data.reportJobId !== jobId || data.searchId !== this.searchId) {
          this.pausePersonReportPolling('El Motor devolvió identificadores que no corresponden a la búsqueda actual.');
          return;
        }
        this.personReportTransientErrors = 0;
        this.applyPersonReportStatus(data);
        if (data.status === 'Completed') {
          if (data.file?.available) {
            this.personReportFileAvailable.set(true);
            this.personReportNotice.set('Tu reporte está listo para descargar.');
            this.isPollingPersonReport.set(false);
          } else {
            this.pausePersonReportPolling('La generación finalizó, pero el archivo PDF no está disponible.');
          }
          return;
        }
        if (this.terminal()) {
          this.pausePersonReportPolling(data.error?.message ||
            (data.status === 'Expired' ? 'El reporte ha vencido.' : 'No fue posible generar el reporte.'));
          return;
        }
        if (!['Queued', 'Delivering', 'RetryScheduled', 'Accepted', 'Processing'].includes(data.status || '')) {
          this.pausePersonReportPolling('El Motor devolvió un estado no reconocido. Consulta el estado más tarde.');
          return;
        }
        this.schedulePersonReportPoll(jobId, 3000);
      },
      error: error => {
        if (!this.ownsSession() || this.reportJobId() !== jobId) return;
        if (error instanceof HttpErrorResponse && (error.status === 502 || error.status === 503 || error.status === 504 || error.status === 0)) {
          this.personReportTransientErrors++;
          if (this.personReportTransientErrors <= 4) {
            this.personReportNotice.set('El servicio de reportes no está disponible temporalmente. Reintentando la consulta...');
            this.schedulePersonReportPoll(jobId, Math.min(this.personReportTransientErrors * 3000, 15000));
            return;
          }
        }
        if (error instanceof HttpErrorResponse && error.status === 410) this.personReportStatus.set('Expired');
        this.pausePersonReportPolling(this.extractErrorMessage(error));
      }
    });
  }

  private applyPersonReportStatus(data: PersonReportStatusResponse): void {
    this.personReportStatus.set(data.status || 'Sin estado');
    this.personReportProgress.set(typeof data.progress?.percentage === 'number'
      ? Math.max(0, Math.min(100, data.progress.percentage)) : null);
    this.personReportFileName.set(data.file?.fileName?.trim() || null);
    this.personReportAccessExpiresAtUtc.set(data.accessExpiresAtUtc || null);
    this.personReportFileExpiresAtUtc.set(data.file?.availableUntilUtc || null);
    this.personReportFileAvailable.set(false);
    if (data.status !== 'Completed') {
      this.personReportNotice.set('Preparando el PDF completo de la búsqueda.');
    }
  }

  private schedulePersonReportPoll(jobId: string, delay: number): void {
    this.clearPersonReportPollTimer();
    if (!this.ownsSession() || this.reportJobId() !== jobId || !this.isPollingPersonReport()) return;
    this.personReportPollTimer = setTimeout(() => {
      this.personReportPollTimer = undefined;
      this.checkPersonReportStatus(jobId);
    }, delay);
  }

  private pausePersonReportPolling(message: string): void {
    this.clearPersonReportPollTimer();
    this.isPollingPersonReport.set(false);
    this.personReportNotice.set(null);
    this.reportError.set(message);
  }

  /** REP-04: descarga el Blob autenticado sólo si REP-03 confirmó disponibilidad. */
  private serverNow(): number {
    return Date.now() + (this.authService.session()?.serverOffsetMs ?? 0);
  }

  downloadPersonReport(): void {
    const jobId = this.reportJobId();
    if (!this.ownsSession() || !jobId || !this.personReportFileAvailable() || this.isDownloadingPersonReport()) return;
    const expirations = [this.personReportAccessExpiresAtUtc(), this.personReportFileExpiresAtUtc()];
    if (expirations.some(value => value && Number.isFinite(Date.parse(value)) && Date.parse(value) <= this.serverNow())) {
      this.personReportFileAvailable.set(false);
      this.personReportStatus.set('Expired');
      this.reportError.set('El acceso al reporte venció.');
      return;
    }
    this.isDownloadingPersonReport.set(true);
    this.reportError.set(null);
    this.personReportDownloadSub = this.personReportApi.downloadReport(jobId)
      .pipe(finalize(() => this.isDownloadingPersonReport.set(false)))
      .subscribe({
        next: response => { void this.savePersonReportFile(jobId, response.body, response.headers.get('Content-Type')); },
        error: error => { void this.handlePersonReportDownloadError(jobId, error); }
      });
  }

  private async savePersonReportFile(jobId: string, blob: Blob | null, contentType: string | null): Promise<void> {
    if (!this.ownsSession() || this.reportJobId() !== jobId) return;
    if (!contentType?.toLowerCase().includes('application/pdf') || !blob || blob.size === 0 ||
        await blob.slice(0, 5).text() !== '%PDF-') {
      this.reportError.set('La descarga no devolvió un archivo PDF válido.');
      return;
    }
    if (!this.ownsSession() || this.reportJobId() !== jobId) return;
    const requestedName = this.personReportFileName() || `reporte-general-${jobId}.pdf`;
    const fileName = requestedName.replace(/[\/\\:*?"<>|\x00-\x1f]/g, '_').trim();
    const cleanName = fileName.toLowerCase().endsWith('.pdf') ? fileName : `${fileName}.pdf`;
    const url = URL.createObjectURL(blob);
    try {
      const link = document.createElement('a');
      link.href = url;
      link.download = cleanName;
      document.body.appendChild(link);
      link.click();
      link.remove();
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }

  private async handlePersonReportDownloadError(jobId: string, error: unknown): Promise<void> {
    if (!this.ownsSession() || this.reportJobId() !== jobId) return;
    let code: string | null = null;
    let message: string | null = null;
    if (error instanceof HttpErrorResponse && error.error instanceof Blob) {
      try {
        const json = JSON.parse(await error.error.text()) as {
          message?: string; errors?: Array<{ code?: string; message?: string }>;
        };
        code = json.errors?.[0]?.code || null;
        message = json.errors?.[0]?.message || json.message || null;
      } catch { /* cuerpo de error no JSON */ }
    }
    if (!this.ownsSession() || this.reportJobId() !== jobId) return;
    if (code === 'REPORT_FILE_NOT_READY' || (error instanceof HttpErrorResponse && error.status === 409)) {
      this.personReportFileAvailable.set(false);
      this.personReportNotice.set('El archivo aún no está listo. Consultando nuevamente el estado.');
      this.resumePersonReportStatus();
      return;
    }
    if (code === 'REPORT_FILE_EXPIRED' || (error instanceof HttpErrorResponse && error.status === 410)) {
      this.personReportFileAvailable.set(false);
      this.personReportStatus.set('Expired');
      this.reportError.set('El archivo PDF ha vencido y ya no se puede descargar.');
      return;
    }
    this.reportError.set(message || this.extractErrorMessage(error));
  }

  private personReportRequestError(error: unknown): string {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 404 || error.status === 410) {
        this.searchHistory.reload();
        return 'La búsqueda temporal ya no está disponible. Puedes actualizar el historial o ejecutar una nueva búsqueda.';
      }
      if (error.status === 409) return 'La búsqueda no tiene resultados o presenta un conflicto para generar el reporte.';
      if (error.status === 422) return 'El generador PDF sólo admite búsquedas de personas.';
    }
    return this.extractErrorMessage(error);
  }

  private clearPersonReportPollTimer(): void {
    if (this.personReportPollTimer) {
      clearTimeout(this.personReportPollTimer);
      this.personReportPollTimer = undefined;
    }
  }

  dispose(): void {
    this.clearPersonReportPollTimer();
    this.personReportRequestSub?.unsubscribe();
    this.personReportStatusSub?.unsubscribe();
    this.personReportDownloadSub?.unsubscribe();
    this.reportJobId.set(null);
    this.personReportStatus.set(null);
    this.personReportNotice.set(null);
    this.personReportProgress.set(null);
    this.personReportFileName.set(null);
    this.personReportAccessExpiresAtUtc.set(null);
    this.personReportFileExpiresAtUtc.set(null);
    this.personReportFileAvailable.set(false);
    this.isRequestingPersonReport.set(false);
    this.isPollingPersonReport.set(false);
    this.isDownloadingPersonReport.set(false);
    this.personReportPolls = 0;
    this.personReportTransientErrors = 0;
  }
}
