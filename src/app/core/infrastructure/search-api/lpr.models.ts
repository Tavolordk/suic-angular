export interface LprDocument {
  documentId: number;
  sourceRecordId?: string | null;
  name?: string | null;
  extension?: string | null;
  fileSize?: number | null;
  totalPages?: number | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  directoryId?: number | null;
  directoryName?: string | null;
  eventId?: string | null;
  metadata?: Record<string, string> | null;
  lookups?: Array<{ code: string; value: string }> | null;
}

export interface LprEvent {
  sourceCode?: string | null;
  sourceName?: string | null;
  eventId?: string | null;
  documents?: LprDocument[] | null;
}

export type LprContext = { profileId: string } | { searchId: string; resultId: string };

export interface LprAccessResult {
  contractVersion: string;
  documentRef: string;
  access?: {
    status: string;
    url?: string | null;
    expiresAtUtc?: string | null;
    actions?: string[] | null;
    error?: { code?: string | null; message?: string | null } | null;
    retryable?: boolean | null;
    retryAfterSeconds?: number | null;
  } | null;
}
