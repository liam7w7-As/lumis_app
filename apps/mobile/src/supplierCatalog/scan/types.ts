import type { ImportDraft, ImportField, ImportIssue } from '../import/model';

export interface CatalogScanPage {
  id: string;
  uri: string;
  name: string;
  sourceType: 'pdf' | 'images';
  pageNumber: number;
  width: number;
  height: number;
  status: 'queued' | 'reading' | 'ready' | 'error';
  error: string | null;
  warnings: string[];
  fingerprint?: string;
}
export interface CatalogScanRow extends ImportDraft { pageId: string }
export interface CatalogScanDraft {
  version: 1;
  pages: CatalogScanPage[];
  rows: CatalogScanRow[];
  preparation: { document: { id: string; uri: string; name: string; fingerprint?: string }; total: number | null; nextPage: number; paused?: boolean } | null;
  skippedPages?: number;
}
export const emptyCatalogScanDraft = (): CatalogScanDraft => ({ version: 1, pages: [], rows: [], preparation: null });
export const CATALOG_SCAN_MAX_PAGES = 500;
export const CATALOG_PDF_MAX_PAGES = 20000;
export const CATALOG_PDF_BLOCK_SIZE = 10;

export interface CatalogScanReviewProps {
  inline?: boolean;
  visible: boolean;
  pdfOnly?: boolean;
  title: string;
  pages: CatalogScanPage[];
  rows: CatalogScanRow[];
  issues: ImportIssue[];
  ready: boolean;
  busy: boolean;
  reading: boolean;
  canRead: boolean;
  canSave: boolean;
  disabled: boolean;
  statusText: string;
  error: string | null;
  quotaText: string;
  hasDraft?: boolean;
  recovery?: boolean;
  onRecover?(): void;
  onPdf(): void;
  onImages(source: 'camera' | 'library'): void;
  onRead(): void;
  onRetry(id: string): void;
  onRemove(id: string): void;
  onToggle(id: string): void;
  onEdit(id: string, values: Partial<Record<ImportField, string>>): Promise<void> | void;
  onSave(): void;
  onClose(): void;
  onDiscard(): void;
  onCancel(): void;
  pdfProgress?: { current: number; total: number | null; paused: boolean; skipped: number };
  onContinuePdf?(): void;
  onFinishPdf?(): void;
}
