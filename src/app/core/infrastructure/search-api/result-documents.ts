import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, OnDestroy, computed, inject, signal } from '@angular/core';
import { Subscription } from 'rxjs';
import { SEARCH_API_BASE_URL } from './search-api.config';
import { ApiResponse, EvidenceOriginDto } from './search-api.models';

interface DocumentAccess {
  status: string;
  url?: string | null;
  actions?: string[] | null;
  error?: { message?: string | null } | null;
  retryable?: boolean;
  retryAfterSeconds?: number | null;
}
export interface ResultDocument {
  id: string;
  name: string;
  provider: string;
  classification?: { providerDescription?: string | null } | null;
  origins: EvidenceOriginDto[];
  access: DocumentAccess;
}
interface DocumentGroup { code: string; name: string; items: ResultDocument[] }
interface DocumentOrigin extends EvidenceOriginDto {
  status: string;
  hasMore?: boolean;
  nextCursor?: string | null;
  retryable?: boolean;
  retryCursor?: string | null;
  retryAfterSeconds?: number | null;
  error?: { message?: string | null } | null;
}
interface DocumentPage { contractVersion: string; status: string; groups: DocumentGroup[]; origins: DocumentOrigin[] }
interface AccessResult { contractVersion: string; documentRef: string; access: DocumentAccess }
const version = 'SPM.Documents.v1';
const statusText: Record<string, string> = {
  Available: '', Empty: 'Sin imágenes documentales.', Partial: 'Consulta parcial. Hay orígenes pendientes.',
  Unavailable: 'Consulta documental no disponible.', NotApplicable: 'Consulta documental no habilitada para esta fuente.',
  ReferenceMissing: 'La fuente carece de una referencia documental.'
};
export function mergeGroups(previous: DocumentGroup[], incoming: DocumentGroup[]): DocumentGroup[] {
  const groups = new Map(previous.map(group => [group.code, group]));
  for (const group of incoming) {
    const items = new Map((groups.get(group.code)?.items ?? []).map(item => [item.id, item]));
    for (const item of group.items ?? []) {
      const prior = items.get(item.id);
      const origins = new Map((prior?.origins ?? []).concat(item.origins ?? []).map(origin =>
        [JSON.stringify([origin.sourceCode, origin.sourceName, origin.sourceRecordId]), origin]));
      items.set(item.id, { ...item, origins: [...origins.values()] });
    }
    groups.set(group.code, { ...group, items: [...items.values()] });
  }
  return [...groups.values()];
}
export function previewUrl(access: DocumentAccess): string | null {
  const url = access?.url;
  if (access?.status !== 'Available' || !access.actions?.includes('Preview') || !url) return null;
  try {
    const source = new URL(url);
    if (source.protocol !== 'http:' && source.protocol !== 'https:') return null;
    return `http://10.241.40.8:8000${source.pathname}${source.search}${source.hash}`;
  } catch {
    return null;
  }
}
function delaySeconds(error: HttpErrorResponse): number {
  const raw = error.headers?.get('Retry-After');
  if (!raw) return 0;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(0, n) : Math.max(0, (Date.parse(raw) - Date.now()) / 1000) || 0;
}
function failure(error: HttpErrorResponse): string {
  const messages: Record<number, string> = { 401: 'Se requiere una sesión vigente.', 404: 'Resultado o referencia no disponible.',
    410: 'El resultado venció. Ejecuta una nueva búsqueda.', 429: 'Demasiadas solicitudes. Intenta más tarde.' };
  return messages[error.status] || error.error?.errors?.[0]?.message || 'El Gestor Documental no está disponible.';
}

/** Instancia por tríptico. Las referencias y URLs viven únicamente mientras está abierto el resultado. */
@Injectable()
export class ResultDocuments implements OnDestroy {
  private readonly http = inject(HttpClient);
  private readonly base = inject(SEARCH_API_BASE_URL);
  private requests = new Subscription();
  private path = '';
  private readonly attempted = new Set<string>();
  private readonly deadlines = new Map<string, number>();
  readonly groups = signal<DocumentGroup[]>([]);
  readonly selectedId = signal('');
  readonly items = computed(() => this.groups().flatMap(group => group.items));
  readonly current = computed(() => this.items().find(item => item.id === this.selectedId()) ?? this.items()[0]);
  readonly position = computed(() => this.items().findIndex(item => item.id === this.current()?.id));
  move(offset: number): void {
    const items = this.items();
    if (items.length) this.selectedId.set(items[(this.position() + offset + items.length) % items.length].id);
  }
  readonly origins = signal<DocumentOrigin[]>([]);
  readonly busy = signal(false);
  readonly message = signal('');
  readonly active = signal(false);
  readonly retryList = signal(false);
  readonly imageMessages = signal<Record<string, string>>({});
  readonly preview = previewUrl;
  describe(status: string): string { return statusText[status] ?? status; }
  reset(): void {
    this.requests.unsubscribe();
    this.requests = new Subscription();
    this.path = '';
    this.attempted.clear();
    this.deadlines.clear();
    this.active.set(false);
    this.busy.set(false);
    this.groups.set([]);
    this.selectedId.set('');
    this.origins.set([]);
    this.message.set('');
    this.imageMessages.set({});
    this.retryList.set(false);
  }
  ngOnDestroy(): void { this.reset(); }
  open(searchId: string, resultId: string): void {
    this.reset();
    this.path = this.base + '/search/' + encodeURIComponent(searchId) + '/results/' + encodeURIComponent(resultId) + '/documents';
    this.active.set(true);
    this.list();
  }
  private hold(key: string, seconds?: number | null): void {
    if (seconds && seconds > 0) this.deadlines.set(key, Date.now() + seconds * 1000);
  }
  waiting(key: string): number {
    return Math.max(0, Math.ceil(((this.deadlines.get(key) ?? 0) - Date.now()) / 1000));
  }
  list(cursor = ''): void {
    if (!this.path || this.busy() || this.waiting('list') || this.waiting('cursor:' + cursor)) return;
    this.busy.set(true);
    this.retryList.set(false);
    this.message.set('');
    const params: Record<string, string> = cursor ? { cursor } : {};
    this.requests.add(this.http.get<ApiResponse<DocumentPage>>(this.path, { params }).subscribe({
      next: response => {
        this.busy.set(false);
        if (!this.apply(response.data, cursor)) this.message.set('Respuesta documental no reconocida.');
        if (!response.success) this.message.set(response.errors?.[0]?.message || 'Consulta documental incompleta.');
      },
      error: (error: HttpErrorResponse) => {
        this.busy.set(false);
        this.apply(error.error?.data, cursor);
        this.hold('list', delaySeconds(error));
        this.message.set(failure(error));
        this.retryList.set(!cursor && !this.origins().some(o => o.retryCursor) && [0,429,502,503,504].includes(error.status));
      }
    }));
  }
  private apply(page: DocumentPage | null | undefined, cursor: string): boolean {
    if (page?.contractVersion !== version || !Array.isArray(page.groups) || !Array.isArray(page.origins)) return false;
    this.groups.set(mergeGroups(cursor ? this.groups() : [], page.groups));
    const key = (o: DocumentOrigin) => JSON.stringify([o.sourceCode || o.sourceName, o.sourceRecordId]);
    const origins = new Map((cursor ? this.origins() : []).map(o => [key(o), o]));
    for (const origin of page.origins) {
      origins.set(key(origin), origin);
      if (origin.retryCursor) this.hold('cursor:' + origin.retryCursor, origin.retryAfterSeconds);
    }
    this.origins.set([...origins.values()]);
    for (const group of page.groups) for (const item of group.items ?? []) this.hold('image:' + item.id, item.access?.retryAfterSeconds);
    this.message.set(this.describe(page.status));
    return true;
  }
  canRenew(item: ResultDocument): boolean {
    return !this.attempted.has(item.id) && !this.waiting('image:' + item.id);
  }
  private imageMessage(id: string, message: string): void {
    this.imageMessages.update(previous => ({ ...previous, [id]: message }));
  }
  renew(item: ResultDocument): void {
    if (!this.path || !this.canRenew(item)) return;
    this.attempted.add(item.id);
    this.imageMessage(item.id, 'Renovando imagen…');
    this.requests.add(this.http.get<ApiResponse<AccessResult>>(this.path + '/' + encodeURIComponent(item.id) + '/access').subscribe({
      next: response => {
        const data = response.data;
        if (!response.success || data?.contractVersion !== version || data.documentRef !== item.id || !data.access) {
          this.imageMessage(item.id, 'No se pudo renovar la imagen.');
          return;
        }
        this.groups.update(groups => groups.map(group => ({ ...group, items: group.items.map(old =>
          old.id === item.id ? { ...old, access: data.access } : old) })));
        this.imageMessage(item.id, previewUrl(data.access) ? '' : data.access.error?.message || 'Imagen no disponible.');
      },
      error: (error: HttpErrorResponse) => this.imageMessage(item.id, failure(error))
    }));
  }
  failed(item: ResultDocument): void {
    if (this.imageMessages()[item.id]) return;
    if (this.canRenew(item)) this.renew(item);
    else this.imageMessage(item.id, 'No se pudo cargar la vista previa.');
  }
}
