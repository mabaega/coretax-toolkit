/**
 * Turn raw portal records into typed spreadsheet cells for the XLSX export.
 *
 * No locale parsing happens downstream, so numbers stay numbers (decimals
 * survive any regional setting), dates become real Excel dates, and
 * identifiers stay text. Detail exports produce one row per transaction line,
 * with the document header fields repeated on each line.
 */

type Row = Record<string, unknown>;

function dateParts(value: unknown): { y: number; m: number; d: number } | null {
  const d = new Date(value as string);
  if (Number.isNaN(d.getTime())) return null;
  return { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate() };
}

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

/** A typed spreadsheet cell: numbers stay numbers, dates stay dates, everything else is text. */
export type Cell = number | string | DateCell;

export interface Table {
  headers: string[];
  rows: Cell[][];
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
    const p = dateParts(text);
    // Unparseable text (e.g. "n/a") stays text rather than becoming a wrong date.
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

export function listToTable(rows: Row[]): Table {
  return toTable(rows.map((r) => r ?? {}));
}

export function detailsToTable(details: unknown[]): Table {
  return toTable(detailsToRows(details));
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
