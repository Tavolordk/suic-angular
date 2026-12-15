import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, input, OnChanges, OnDestroy, output, signal } from '@angular/core';
import { Subscription } from 'rxjs';
import { SEARCH_API_BASE_URL } from '../../../../core/infrastructure/search-api/search-api.config';
import type { LprContext, LprEvent } from '../../../../core/infrastructure/search-api/lpr.models';
import { accessPath, eventViews, failure, type LprFile, type LprResponse, pdfNotice, readyUrl } from './lpr-view';

type Problem = ReturnType<typeof failure>;
interface Preview { file: LprFile; url: string; renewed: boolean }

@Component({
  selector: 'app-lpr-events',
  standalone: true,
  templateUrl: './lpr-events.html',
  styleUrl: './lpr-events.scss'
})
export class LprEvents implements OnChanges, OnDestroy {
  readonly context = input.required<LprContext>();
  readonly events = input.required<LprEvent[]>();
  readonly newSearch = output<void>();
  readonly rows = computed(() => eventViews(this.events()));
  readonly count = computed(() => this.rows().reduce((sum, row) => sum + row.files.length, 0));
  readonly index = signal(0);
  readonly current = computed(() => this.rows()[this.index()]);
  readonly pending = signal('');
  readonly preview = signal<Preview | null>(null);
  readonly problems = signal(new Map<string, Problem>());
  readonly now = signal(Date.now());
  readonly notice = pdfNotice;
  private readonly http = inject(HttpClient);
  private readonly base = inject(SEARCH_API_BASE_URL);
  private request?: Subscription;
  private revision = 0;
  private clock?: ReturnType<typeof setInterval>;

  ngOnChanges(): void {
    this.close();
    this.index.set(0);
    this.problems.set(new Map());
  }

  ngOnDestroy(): void { this.close(); }

  close(): void {
    this.cancelPreview();
    clearInterval(this.clock);
    this.clock = undefined;
  }

  select(index: number): void {
    this.cancelPreview();
    this.index.set(index);
    this.updateClock();
  }

  private cancelPreview(): void {
    this.revision++;
    this.request?.unsubscribe();
    this.preview.set(null);
    this.pending.set('');
  }

  private updateClock(): void {
    this.now.set(Date.now());
    clearInterval(this.clock);
    if ([...this.problems().values()].some(p => p.retryable && this.wait(p))) {
      this.clock = setInterval(() => this.updateClock(), 1000);
    }
  }

  wait(problem: Problem): number {
    return Math.max(0, Math.ceil((problem.until - this.now()) / 1000));
  }

  private report(file: LprFile, problem: Problem): void {
    this.pending.set('');
    this.preview.set(null);
    this.problems.update(previous => new Map(previous).set(file.key, problem));
    this.updateClock();
  }

  open(file: LprFile, renewed = false): void {
    const problem = this.problems().get(file.key);
    if (this.pending() === file.key || (problem && (!problem.retryable || problem.until > Date.now()))) return;
    this.cancelPreview();
    const revision = this.revision;
    const context = this.context();
    const path = accessPath(context, file.id);
    const temporal = 'searchId' in context;
    if (!path) {
      this.report(file, failure(404, null, null, temporal));
      return;
    }
    this.pending.set(file.key);
    this.problems.update(previous => {
      const next = new Map(previous);
      next.delete(file.key);
      return next;
    });
    // Sólo el Motor pasa por el interceptor SPM. La URL firmada se entrega directamente a img.
    this.request = this.http.get<LprResponse>(this.base + path, { observe: 'response', transferCache: false })
      .subscribe({
        next: response => {
          if (this.revision !== revision) return;
          this.pending.set('');
          const body = response.body;
          const url = body && readyUrl(body, file.id);
          if (!url) {
            this.report(file, failure(response.status, body, response.headers.get('Retry-After'), temporal));
            return;
          }
          const expiry = body?.data?.access?.expiresAtUtc;
          const image = { file, url, renewed };
          this.preview.set(image);
          if (expiry && Date.parse(expiry) <= Date.now()) this.failed(image);
        },
        error: (error: HttpErrorResponse) => {
          if (this.revision !== revision) return;
          this.report(file, failure(error.status, error.error, error.headers?.get('Retry-After') ?? null, temporal));
        }
      });
  }

  failed(image: Preview): void {
    if (image !== this.preview()) return;
    if (!image.renewed) {
      this.open(image.file, true);
      return;
    }
    this.report(image.file, { ...failure(0, null, null, false),
      message: 'No se pudo cargar la imagen después de renovar el enlace. Revisa la conexión al servidor de imágenes.' });
  }
}
