import type { LprAccessResult, LprContext, LprDocument, LprEvent } from '../../../../core/infrastructure/search-api/lpr.models';
import type { ApiResponse } from '../../../../core/infrastructure/search-api/search-api.models';

export type LprResponse = ApiResponse<LprAccessResult | null>;
export const pdfNotice = 'LPR_EVENTS_NOT_RENDERED · El PDF no incluye eventos ni imágenes LPR.';

export function accessPath(context: LprContext, id: number): string | null {
  if (!Number.isSafeInteger(id) || id < 0) return null;
  const path = 'profileId' in context
    ? context.profileId && '/consolidated-profiles/' + encodeURIComponent(context.profileId)
    : context.searchId && context.resultId && '/search/' + encodeURIComponent(context.searchId)
      + '/results/' + encodeURIComponent(context.resultId);
  return path ? path + '/lpr/documents/' + id + '/access' : null;
}

const highlights: Record<string, string> = {
  tipoImagen: 'Tipo de imagen', timestampDetectionLpr: 'Detección', plateNumber: 'Placa',
  repuveNiv: 'VIN / NIV', sensorLprId: 'Sensor', reliability: 'Confianza OCR', eventStatus: 'Estado del evento'
};

function fields(values: Record<string, unknown>) {
  return Object.entries(values).filter(([, value]) => value != null && value !== '')
    .map(([label, value]) => ({ label, value: String(value) }));
}

function documentView(doc: LprDocument, key: string) {
  const metadata = doc.metadata ?? {};
  const main = Object.entries(highlights).flatMap(([code, label]) =>
    metadata[code] ? [{ label, value: metadata[code] }] : []);
  const extra = fields(metadata).filter(field => !Object.prototype.hasOwnProperty.call(highlights, field.label));
  const info = fields({
    'Documento': doc.documentId, 'Registro de origen': doc.sourceRecordId, 'Extensión': doc.extension,
    'Tamaño (bytes)': doc.fileSize, 'Páginas': doc.totalPages, 'Creación': doc.createdAt,
    'Actualización': doc.updatedAt, 'ID de directorio': doc.directoryId, 'Directorio': doc.directoryName,
    'Evento del archivo': doc.eventId
  });
  return { key, id: doc.documentId, name: doc.name || 'Documento ' + doc.documentId,
    main, extra, info, lookups: doc.lookups ?? [] };
}

// Los índices sólo distinguen ocurrencias de la misma colección. No generan IDs del Motor.
export function eventViews(events: LprEvent[]) {
  return events.map((event, index) => {
    const docs = event.documents ?? [];
    const key = JSON.stringify([event.eventId || docs[0]?.documentId, index]);
    return { key, event, files: docs.map((doc, i) => documentView(doc, key + '/' + doc.documentId + '/' + i)) };
  });
}
export type LprFile = ReturnType<typeof documentView>;

export function readyUrl(response: LprResponse, id: number): string | null {
  const data = response?.data;
  const access = data?.access;
  if (!response?.success || data?.contractVersion !== 'SPM.LprDocuments.v1' ||
      data.documentRef !== String(id) || access?.status !== 'Ready' || !access.url ||
      (access.actions && !access.actions.includes('Preview'))) return null;
  try {
    const parsed = new URL(access.url);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) return null;
    return access.url;
  } catch { return null; }
}

export function failure(status: number, body: LprResponse | null, header: string | null, temporal: boolean) {
  const access = body?.data?.access;
  const messages: Record<number, string> = {
    401: 'La sesión venció. Vuelve a iniciar sesión.',
    403: 'No tienes permiso para consultar este archivo.',
    404: 'La referencia del archivo ya no está disponible.',
    410: temporal ? 'El resultado temporal venció. Inicia una nueva búsqueda.' : 'El archivo ya no está disponible.',
    422: 'Este formato no permite vista previa.',
    429: 'Se alcanzó el límite de consultas. Inténtalo más tarde.',
    502: 'El proveedor de imágenes no respondió correctamente.',
    503: 'El servicio de imágenes no está disponible.',
    504: 'Se agotó el tiempo de espera del archivo.'
  };
  const error = body?.errors?.[0] ?? access?.error;
  const retryable = ![401, 403, 404, 410, 422].includes(status) &&
    (access?.retryable ?? [0, 429, 502, 503, 504].includes(status));
  const headerSeconds = !header ? 0 : /^\d+$/.test(header.trim()) ? Number(header) :
    Math.ceil((Date.parse(header) - Date.now()) / 1000) || 0;
  const delay = Math.max(0, headerSeconds, access?.retryAfterSeconds ?? 0);
  return { message: messages[status] || error?.message || 'Vista previa no disponible.',
    code: error?.code, retryable, until: Date.now() + delay * 1000, expired: temporal && status === 410 };
}
