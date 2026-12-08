import type { ListFilter, ListRequestBody, PeriodFilter } from './types';

export const MONTH_NAMES = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
] as const;

export const MIN_TAX_YEAR = 2020;

/** The upper bound moves with the calendar instead of the old hard-coded 2030. */
export function maxTaxYear(now = new Date()): number {
  return now.getFullYear() + 1;
}

/** CoreTax tax-period code for a month (1-12), e.g. 3 -> `TD.00703`. */
export function periodCode(month: number): string {
  return `TD.007${String(month).padStart(2, '0')}`;
}

export function validatePeriod(p: PeriodFilter, now = new Date()): string | null {
  if (!Number.isInteger(p.year) || p.year < MIN_TAX_YEAR || p.year > maxTaxYear(now)) {
    return `Tahun pajak harus antara ${MIN_TAX_YEAR} dan ${maxTaxYear(now)}.`;
  }
  const validMonth = (m: number) => Number.isInteger(m) && m >= 1 && m <= 12;
  if (!validMonth(p.monthFrom) || !validMonth(p.monthTo)) return 'Bulan tidak valid.';
  if (p.monthFrom > p.monthTo) return 'Bulan "Dari" tidak boleh lebih besar dari bulan "Sampai".';
  return null;
}

export function describePeriod(p: PeriodFilter): string {
  const from = MONTH_NAMES[p.monthFrom - 1];
  const to = MONTH_NAMES[p.monthTo - 1];
  return p.monthFrom === p.monthTo ? `${from} ${p.year}` : `${from}–${to} ${p.year}`;
}

const PERIOD_FIELDS = ['TaxInvoiceYear', 'TaxInvoicePeriod'];
const PERIOD_LIKE = /year|period|masa|tahun/i;

function upsertFilter(filters: ListFilter[], name: string, value: unknown, matchMode: string): void {
  const existing = filters.find((f) => f.PropertyName === name);
  if (existing) {
    existing.Value = value;
    return;
  }
  filters.push({ PropertyName: name, Value: value, MatchMode: matchMode, CaseSensitive: true, AsString: false });
}

/**
 * Turn the list request the portal last sent into a "fetch everything for
 * this period" request: same filters and taxpayer, `Rows: 0` (no paging), and
 * the year / period filters overwritten.
 *
 * Starting from the portal's own request keeps every other filter the user
 * set in the table (status, counterparty, ...), and avoids having to know the
 * full request schema of an undocumented API.
 */
export function buildPeriodListRequest(base: ListRequestBody, period: PeriodFilter): ListRequestBody {
  const body: ListRequestBody = structuredClone(base);
  body.Rows = 0;
  if (!Array.isArray(body.Filters)) {
    // Without a filter list the period cannot be applied, and `Rows: 0` would
    // then return everything while the panel reports a single period.
    throw new Error('Permintaan tabel CoreTax tidak memuat daftar filter, sehingga periode tidak bisa diterapkan. Data tidak diambil.');
  }

  // Our year/period names are verified for e-Faktur only. If the captured
  // request already filters on a differently named year/period field, adding
  // ours would AND the two and silently keep the portal's narrower period.
  const foreign = body.Filters.map((f) => f.PropertyName).filter(
    (name) => !PERIOD_FIELDS.includes(name) && PERIOD_LIKE.test(name),
  );
  if (foreign.length > 0) {
    throw new Error(
      `Tabel ini memfilter periode lewat field yang belum dikenali (${foreign.join(', ')}), sehingga hasilnya bisa hanya sebagian. Data tidak diambil.`,
    );
  }

  upsertFilter(body.Filters, 'TaxInvoiceYear', period.year, 'equals');
  const codes: string[] = [];
  for (let m = period.monthFrom; m <= period.monthTo; m++) codes.push(periodCode(m));
  upsertFilter(body.Filters, 'TaxInvoicePeriod', codes, 'contains');
  return body;
}
