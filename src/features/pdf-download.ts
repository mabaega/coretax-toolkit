import type { CoreTaxApi } from '@/core/api';
import { fileTimestamp } from '@/core/filename';
import type { PageDef } from '@/core/pages';
import { runQueue, type QueueFailure } from '@/core/queue';
import { savePdf, saveZip } from '@/core/save';
import type { CoreTaxRow } from '@/core/types';

export interface PdfProgress {
  done: number;
  total: number;
  label: string;
}

export interface PdfJobOptions {
  page: PageDef;
  rows: CoreTaxRow[];
  asZip: boolean;
  delayMs: number;
  signal: AbortSignal;
  onProgress: (p: PdfProgress) => void;
}

export interface PdfJobReport {
  requested: number;
  saved: number;
  failures: QueueFailure<CoreTaxRow>[];
  cancelled: boolean;
  authFailed: boolean;
  zipName: string | null;
  durationMs: number;
}

/**
 * Download the PDF of every row.
 *
 * - Separate files: each PDF is saved as soon as it arrives, as before.
 * - ZIP: PDFs are collected in memory and saved as one archive at the end,
 *   which avoids the browser's "allow multiple downloads" prompt and a
 *   Downloads folder full of loose files. If the job is cancelled or the
 *   session expires midway, the PDFs already fetched are still saved.
 */
export async function downloadPdfs(api: CoreTaxApi, opts: PdfJobOptions): Promise<PdfJobReport> {
  const started = Date.now();
  const { page } = opts;
  const collected: { name: string; bytes: Uint8Array }[] = [];

  const queue = await runQueue(
    opts.rows,
    async (row, signal) => {
      const bytes = await api.pdf(page, row, signal);
      const name = page.pdf.filename(row);
      if (opts.asZip) collected.push({ name, bytes });
      else savePdf(bytes, name);
    },
    {
      delayMs: opts.delayMs,
      signal: opts.signal,
      onProgress: (p) =>
        opts.onProgress({ done: p.done, total: p.total, label: String(p.current[page.keyField] ?? p.current.RecordId ?? '') }),
    },
  );

  let zipName: string | null = null;
  if (opts.asZip && collected.length > 0) {
    zipName = `CoreTax_${page.exportPrefix}_PDF_${fileTimestamp()}.zip`;
    saveZip(collected, zipName);
  }

  return {
    requested: opts.rows.length,
    saved: queue.results.length,
    failures: queue.failures,
    cancelled: queue.cancelled,
    authFailed: queue.authFailed,
    zipName,
    durationMs: Date.now() - started,
  };
}
