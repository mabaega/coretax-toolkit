/**
 * Turn raw portal records into typed spreadsheet cells for the XLSX export.
 *
 * No locale parsing happens downstream, so numbers stay numbers (decimals
 * survive any regional setting), dates become real Excel dates, and
 * identifiers stay text. Detail exports produce one row per transaction line,
 * with the document header fields repeated on each line.
 */

type Row = Record<string, unknown>;

/**
 * Calendar day of an ISO timestamp, read literally from the text.
 *
 * The portal sends local Jakarta times such as `2025-01-14T00:00:00+07:00`.
 * Going through `new Date()` would shift the day on a computer in another time
 * zone, and V8's legacy parser also accepts non-dates like "Agus 1". Only
 * `YYYY-MM-DD...` strings count; anything else stays text.
 */
function dateParts(value: unknown): { y: number; m: number; d: number } | null {
  const match = typeof value === 'string' ? /^(\d{4})-(\d{2})-(\d{2})(?![\d])/.exec(value) : null;
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (y < 1900 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  return { y, m, d };
}

/** .NET's "not set" DateTime (0001-01-01). It is a placeholder, not a date. */
const isUnsetDate = (value: string): boolean => value.startsWith('0001-01-01');

/** Excel serial number of a calendar day (days since 1899-12-30, whole days). */
export function excelSerial(y: number, m: number, d: number): number {
  return Date.UTC(y, m - 1, d) / 86_400_000 + 25_569;
}

/**
 * Integers of 13+ digits are identifiers in practice (Excel would show
 * 1.23E+12 and drop everything past the 15th digit). Real amounts never get
 * this long, so they stay numbers.
 */
const looksLikeIdentifier = (n: number): boolean => Number.isInteger(n) && Math.abs(n) >= 1e12;

/** Columns whose numeric-looking values are identifiers, so a year rule must not touch them. */
const isIdentifierColumn = (key: string): boolean =>
  key.includes('tin') || key.includes('number') || key.includes('place') || key.includes('code') ||
  key.includes('reference') || key.includes('npwp');

function collectHeaders(rows: Row[]): string[] {
  const headers = new Set<string>();
  for (const row of rows) for (const key of Object.keys(row)) headers.add(key);
  return [...headers];
}

/** A calendar day, written as a real Excel date (serial number + date format). */
export interface DateCell {
  date: number;
}

/** A number shown with a number format: thousands separators with 2 decimals, or a percentage. */
export interface NumberCell {
  num: number;
  fmt: 'money' | 'percent';
}

/** A typed spreadsheet cell: numbers stay numbers, dates stay dates, everything else is text. */
export type Cell = number | string | DateCell | NumberCell;

export interface Table {
  headers: string[];
  rows: Cell[][];
  /** Column widths in characters (summary exports only). */
  widths?: number[];
}

/** How a summary column is presented. Defaults to `text`. */
export type ColumnKind =
  | 'text'
  | 'date' // ISO timestamp -> real Excel date
  | 'money' // amount with thousands separators and 2 decimals
  | 'percent' // 0.12 -> 12.00%
  | 'number' // plain number (General format)
  | 'int' // whole number, also from a digit string ("2025")
  | 'month' // tax period code TD.00703 -> 3
  | 'index'; // 0-based position -> 1-based

/**
 * A column of the "Ringkas" (summary) export: which field, what to call it,
 * how to show it. Declared per page as data, like everything else in pages.ts.
 */
export interface ColumnSpec {
  key: string;
  label: string;
  kind?: ColumnKind;
  width?: number;
  /** Translate known raw values (e.g. GOODS -> Barang); unknown values pass through. */
  map?: Record<string, string>;
}

function toCell(header: string, raw: unknown): Cell {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return String(raw);
    return looksLikeIdentifier(raw) ? String(raw) : raw;
  }
  if (typeof raw === 'boolean') return raw ? 'TRUE' : 'FALSE';
  if (typeof raw === 'object') return JSON.stringify(raw);

  const text = String(raw);
  const key = header.toLowerCase();
  // Only strings are ever dates. A column name that merely contains "date"
  // ("IsValidated", "UpdatedCount") must not turn a boolean or number into 1970-01-01.
  if (key.includes('date')) {
    if (isUnsetDate(text)) return '';
    const p = dateParts(text);
    // Anything that is not an ISO date (e.g. "n/a") stays text rather than becoming a wrong date.
    return p ? { date: excelSerial(p.y, p.m, p.d) } : text;
  }
  // The portal sends years as strings ("2025"); they are quantities, not identifiers.
  if (key.includes('year') && !isIdentifierColumn(key) && /^\d{1,4}$/.test(text)) return Number(text);
  return text;
}

function toTable(rows: Row[]): Table {
  const headers = collectHeaders(rows);
  return { headers, rows: rows.map((row) => headers.map((h) => toCell(h, row[h]))) };
}

const numeric = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  return typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null;
};

/** One value of a summary column. Values that do not fit the kind stay text, never a guess. */
function columnCell(col: ColumnSpec, raw: unknown): Cell {
  if (raw === null || raw === undefined || raw === '') return '';
  switch (col.kind ?? 'text') {
    case 'date': {
      const text = String(raw);
      if (isUnsetDate(text)) return '';
      const p = dateParts(text);
      return p ? { date: excelSerial(p.y, p.m, p.d) } : text;
    }
    case 'money':
    case 'percent': {
      const n = numeric(raw);
      return n === null ? String(raw) : { num: n, fmt: col.kind === 'percent' ? 'percent' : 'money' };
    }
    case 'number':
    case 'int': {
      const n = numeric(raw);
      return n === null ? String(raw) : n;
    }
    case 'index': {
      const n = numeric(raw);
      return n === null ? String(raw) : n + 1;
    }
    case 'month': {
      const m = /^TD\.007(\d{2})$/.exec(String(raw));
      return m ? Number(m[1]) : String(raw);
    }
    default: {
      if (typeof raw === 'boolean') return raw ? 'Ya' : 'Tidak';
      if (typeof raw === 'object') return JSON.stringify(raw);
      const text = String(raw);
      return col.map?.[text] ?? text;
    }
  }
}

function toSummaryTable(rows: Row[], columns: ColumnSpec[]): Table {
  return {
    headers: columns.map((c) => c.label),
    rows: rows.map((row) => columns.map((c) => columnCell(c, row[c.key]))),
    widths: columns.map((c) => c.width ?? 16),
  };
}

/** One table row per list record; with `columns`, only those columns, labelled and formatted. */
export function listToTable(rows: Row[], columns?: ColumnSpec[]): Table {
  const clean = rows.map((r) => r ?? {});
  return columns ? toSummaryTable(clean, columns) : toTable(clean);
}

/** Arrays that are expanded into their own rows rather than inlined. */
const EXPANDED_ARRAYS = new Set(['Rows', 'DownpaymentHistories']);

export function flattenObject(obj: Row, prefix = ''): Row {
  const out: Row = {};
  for (const [key, value] of Object.entries(obj ?? {})) {
    const name = prefix ? `${prefix}_${key}` : key;
    if (value === null || value === undefined) {
      out[name] = '';
    } else if (Array.isArray(value)) {
      if (!EXPANDED_ARRAYS.has(key)) out[name] = JSON.stringify(value);
    } else if (typeof value === 'object') {
      Object.assign(out, flattenObject(value as Row, name));
    } else {
      out[name] = value;
    }
  }
  return out;
}

/**
 * Flatten detail responses (`{ Payload: { FormData: "<json>", ... } }`) into
 * one row per transaction line.
 */
export function detailsToRows(details: unknown[]): Row[] {
  const rows: Row[] = [];
  details.forEach((doc, docIndex) => {
    const payload = (doc as { Payload?: Row } | null)?.Payload;
    if (!payload) return;

    let form: Row = {};
    if (typeof payload.FormData === 'string') {
      try {
        form = JSON.parse(payload.FormData) as Row;
      } catch {
        return; // unreadable document: skip it, as the original did
      }
    }

    const { FormData: _formData, FormDataObj: _formDataObj, ...header } = payload;
    const base: Row = { ...flattenObject(header), ...flattenObject(form) };
    delete base.TransactionDetailsData_Rows;
    delete base.TransactionDetailsData_FooterRow_DownpaymentHistories;

    const lines = (form.TransactionDetailsData as { Rows?: unknown } | undefined)?.Rows;
    if (!Array.isArray(lines) || lines.length === 0) {
      rows.push({ ...base, DocumentIndex: docIndex });
      return;
    }
    lines.forEach((line, rowIndex) => {
      rows.push({ ...base, ...flattenObject(line as Row, 'Row'), RowIndex: rowIndex, DocumentIndex: docIndex });
    });
  });
  return rows;
}

export function detailsToTable(details: unknown[], columns?: ColumnSpec[]): Table {
  const rows = detailsToRows(details);
  return columns ? toSummaryTable(rows, columns) : toTable(rows);
}
