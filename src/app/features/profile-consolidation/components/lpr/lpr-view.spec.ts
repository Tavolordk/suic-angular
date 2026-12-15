import { describe, expect, it } from 'vitest';
import { accessPath, eventViews, failure, readyUrl } from './lpr-view';
import type { LprResponse } from './lpr-view';

describe('LPR Vehicle v1', () => {
  it('elige sólo los identificadores del contexto activo', () => {
    expect(accessPath({ searchId: 's', resultId: 'r' }, 15234))
      .toBe('/search/s/results/r/lpr/documents/15234/access');
    expect(accessPath({ profileId: 'p' }, 15234))
      .toBe('/consolidated-profiles/p/lpr/documents/15234/access');
    expect(accessPath({ profileId: '' }, 17)).toBeNull();
    expect(accessPath({ profileId: 'p' }, NaN)).toBeNull();
  });

  it('conserva observaciones sin ID y los metadatos y coincidencias de cada archivo', () => {
    const rows = eventViews([
      { eventId: null, documents: [
        { documentId: 1, metadata: { plateNumber: '00123', sensorLprId: '0006' }, totalPages: 0,
          lookups: [{ code: 'VIN', value: 'ABC' }, { code: 'PLACA', value: '00123' }] }
      ] },
      { eventId: null, documents: [
        { documentId: 2, metadata: { plateNumber: '00123', timestampDetectionLpr: '2026-12-15 10:01:02' } },
        { documentId: 3, metadata: { otro: '004' } }, { documentId: 4 }
      ] }
    ]);
    expect(rows[0].key).not.toBe(rows[1].key);
    expect(rows.map(row => row.files.length)).toEqual([1, 3]);
    expect(rows[0].files[0].lookups).toHaveLength(2);
    expect(rows[0].files[0].info).toContainEqual({ label: 'Páginas', value: '0' });
    expect(rows[0].files[0].main).toContainEqual({ label: 'Sensor', value: '0006' });
    expect(rows[1].files[0].main).toContainEqual({ label: 'Detección', value: '2026-12-15 10:01:02' });
    expect(rows[1].files[1].extra).toEqual([{ label: 'otro', value: '004' }]);
    expect(rows[1].files[2].main).toEqual([]);
    expect(eventViews([])).toEqual([]);
  });

  it('admite únicamente la URL de vista previa autorizada para el documento solicitado', () => {
    const url = 'https://example.invalid/a?signature=test';
    const response = (status: string, link = url): LprResponse => ({
      success: true, data: { contractVersion: 'SPM.LprDocuments.v1', documentRef: '34',
        access: { status, url: link, actions: ['Preview'], expiresAtUtc: null } }
    });
    expect(readyUrl(response('Ready'), 34)).toBe(url);
    expect(readyUrl(response('Available'), 34)).toBeNull();
    expect(readyUrl(response('Ready'), 35)).toBeNull();
    expect(readyUrl(response('Ready', 'file:///tmp/local'), 34)).toBeNull();
  });

  it('respeta las instrucciones del Motor y distingue los resultados vencidos', () => {
    expect(failure(410, null, null, true).expired).toBe(true);
    expect(failure(410, null, null, false).expired).toBe(false);
    for (const status of [401, 403, 404, 410, 422]) expect(failure(status, null, null, true).retryable).toBe(false);
    for (const status of [502, 503, 504]) expect(failure(status, null, null, true).retryable).toBe(true);
    const start = Date.now();
    expect(failure(429, null, '15', true).until).toBeGreaterThanOrEqual(start + 15000);
    expect(failure(503, { success: false, data: { contractVersion: 'SPM.LprDocuments.v1',
      documentRef: '34', access: { status: 'Unavailable', retryable: false } } }, null, true).retryable).toBe(false);
  });
});
