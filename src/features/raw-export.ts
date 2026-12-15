import type { CoreTaxApi } from '@/core/api';
import { detailsToTable, listToTable, type ColumnSpec } from '@/core/table';
import { tableToXlsx } from '@/core/xlsx';
import { fileTimestamp } from '@/core/filename';
import type { PageDef } from '@/core/pages';
import { buildPeriodListRequest } from '@/core/period';
import { runQueue, type QueueFailure } from '@/core/queue';
import { saveJson, saveXlsx } from '@/core/save';
import type { ListCapture } from '@/core/session';
import type { CoreTaxRow, PeriodFilter } from '@/core/types';

export type RawFormat = 'json' | 'xlsx';

export interface RawProgress {
  phase: 'list' | 'details';
  done: number;
  total: number;
  label: string;
}

export interface RawJobOptions {
  page: PageDef;
  capture: ListCapture;
  period: PeriodFilter;
  format: RawFormat;
  includeDetails: boolean;
  /** Summary columns for the Excel export; omit for every column. */
  columns?: PageDef['columns'];
  delayMs: number;
  signal: AbortSignal;
  onProgress: (p: RawProgress) => void;
}

export interface SavedFile {
  name: string;
  records: number;
  sizeKb: number;
}

export interface RawJobReport {
  files: SavedFile[];
  detailFailures: QueueFailure<CoreTaxRow>[];
  cancelled: boolean;
  authFailed: boolean;
  durationMs: number;
}

/** Fetch every record of a period, without paging. Shared with the PDF "period" source. */
export async function fetchPeriodRows(
  api: CoreTaxApi,
  capture: ListCapture,
  period: PeriodFilter,
  signal?: AbortSignal,
): Promise<CoreTaxRow[]> {
  if (!capture.requestBody) {
    throw new Error('Permintaan daftar belum tertangkap. Klik "Cari"/refresh pada tabel CoreTax terlebih dahulu.');
  }
  return api.listAll(capture.url, buildPeriodListRequest(capture.requestBody, period), signal);
}

function save(
  data: unknown[],
  name: string,
  format: RawFormat,
  kind: 'list' | 'details',
  columns?: ColumnSpec[],
): SavedFile {
  if (format === 'xlsx') {
    const table = kind === 'list' ? listToTable(data as Record<string, unknown>[], columns) : detailsToTable(data, columns);
    const bytes = tableToXlsx(table);
    saveXlsx(bytes, name);
    return { name, records: data.length, sizeKb: Math.max(1, Math.round(bytes.byteLength / 1024)) };
  }
  const content = JSON.stringify(data, null, 2);
  saveJson(content, name);
  return { name, records: data.length, sizeKb: Math.max(1, Math.round(new Blob([content]).size / 1024)) };
}

/**
 * Raw export: the list for a period (one file) and, optionally for e-Faktur,
 * the full detail document of every record (a second file).
 * File names follow the original Raw-Data Downloader pattern.
 */
export async function exportRaw(api: CoreTaxApi, opts: RawJobOptions): Promise<RawJobReport> {
  const started = Date.now();
  const { page, period, format } = opts;
  const stamp = fileTimestamp();
  const suffix = `${period.year}_${period.monthFrom}_${period.monthTo}_${stamp}.${format}`;
  const report: RawJobReport = { files: [], detailFailures: [], cancelled: false, authFailed: false, durationMs: 0 };

  opts.onProgress({ phase: 'list', done: 0, total: 0, label: 'Mengambil daftar dari server…' });
  const rows = await fetchPeriodRows(api, opts.capture, period, opts.signal);
  report.files.push(save(rows, `coretax_${page.exportPrefix}_${suffix}`, format, 'list', opts.columns?.list));

  if (opts.includeDetails && page.detail && rows.length > 0) {
    const queue = await runQueue(rows, (row, signal) => api.detail(page, row, opts.capture.requestBody, signal), {
      delayMs: opts.delayMs,
      signal: opts.signal,
      onProgress: (p) =>
        opts.onProgress({
          phase: 'details',
          done: p.done,
          total: p.total,
          label: String(p.current.ReturnNumber ?? p.current.TaxInvoiceNumber ?? p.current.RecordId ?? ''),
        }),
    });
    report.detailFailures = queue.failures;
    report.cancelled = queue.cancelled;
    report.authFailed = queue.authFailed;

    const details = queue.results.map((r) => r.value);
    // Save partial results too: on a long run, losing everything to one
    // cancel or an expired session is worse than an incomplete file.
    if (details.length > 0) {
      report.files.push(save(details, `coretax_${page.exportPrefix}-details_${suffix}`, format, 'details', opts.columns?.detail));
    }
  }

  report.durationMs = Date.now() - started;
  return report;
}
