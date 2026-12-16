/** File types that can be ingested. */
export const SUPPORTED_EXTENSIONS = ['.md', '.txt', '.pdf'];

/** The file types as the list filter uses them, without the dot. */
export const DOCUMENT_TYPES = SUPPORTED_EXTENSIONS.map((extension) =>
  extension.slice(1),
);

/** Columns the documents list can be sorted by. */
export const DOCUMENT_SORT_COLUMNS = [
  'name',
  'type',
  'size',
  'uploadedAt',
  'ingestedAt',
  'status',
  'chunks',
] as const;

/** Biggest file the upload route accepts. */
export const MAX_FILE_SIZE = 5 * 1024 * 1024;

/** Most files in one upload. */
export const MAX_FILES = 10;

/**
 * Postgres channels (LISTEN / NOTIFY).
 * The API sends UPLOADED to wake the worker. The worker sends STATUS when a file changes status.
 */
export const DOCUMENT_UPLOADED_CHANNEL = 'document_uploaded';
export const DOCUMENT_STATUS_CHANNEL = 'document_status';

/** The message on DOCUMENT_STATUS_CHANNEL, as JSON. */
export interface DocumentStatusEvent {
  name: string;
  status: 'WAITING' | 'PROCESSING' | 'READY' | 'FAILED';
  error?: string | null;
}
