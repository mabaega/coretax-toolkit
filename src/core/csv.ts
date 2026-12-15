/**
 * CSV conversion for raw exports.
 *
 * The output format deliberately matches the original Raw-Data Downloader
 * column-for-column, because users import these files into spreadsheets and
 * accounting tools. Behaviour worth knowing:
 *   - Numeric values in TIN / number / code / place columns get a leading `'`
 *     so Excel keeps them as text (no lost leading zeros, no 1.2E+15).
 *   - Columns containing "date" are normalised to YYYY-MM-DD.
 *   - Detail exports produce one CSV row per transaction line, with document
 *     header fields repeated on each line.
 */

type Row = Record<string, unknown>;

const isNumericLike = (v: unknown): boolean =>
  v !== '' && !Array.isArray(v) && typeof v !== 'boolean' && v !== null && !Number.isNaN(Number(v));

function dateParts(value: unknown): { y: number; m: number; d: number } | null {
  const d = new Date(value as string);
  if (Number.isNaN(d.getTime())) return null;
  return { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate() };
}

function toDateString(value: unknown): string {
  const p = dateParts(value);
  if (!p) return String(value);
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
}

/** Excel serial number of a calendar day (days since 1899-12-30, whole days). */
export function excelSerial(y: number, m: number, d: number): number {
  return Date.UTC(y, m - 1, d) / 86_400_000 + 25_569;
}

/**
 * Values that are identifiers in practice, whatever the column is called:
 * a digit string with a leading zero (would lose it) or 12+ digits (Excel
 * shows 1.23E+12 and drops everything past the 15th digit), or an integer of
 * 13+ digits. Real amounts never get this long, so they stay numbers.
 */
function looksLikeIdentifier(value: unknown): boolean {
  if (typeof value === 'string') {
    return /^\d+$/.test(value) && (value.length >= 12 || (value.length > 1 && value.startsWith('0')));
  }
  return typeof value === 'number' && Number.isInteger(value) && Math.abs(value) >= 1e12;
}

/** Columns whose numeric-looking values are identifiers and must stay text. */
const isIdentifierColumn = (key: string): boolean =>
  key.includes('tin') || key.includes('number') || key.includes('place') || key.includes('code') ||
  key.includes('reference') || key.includes('npwp');

function formatValue(header: string, value: unknown): string {
  if (value === null || value === undefined) return '';
  const key = header.toLowerCase();

  if (key.includes('date')) return toDateString(value);

  if (isIdentifierColumn(key)) {
    return isNumericLike(value) ? `'${String(value)}` : String(value);
  }

  if (looksLikeIdentifier(value)) return `'${String(value)}`;

  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export function escapeCell(header: string, raw: unknown): string {
  if (header.toLowerCase().includes('index')) return String(raw ?? '');

  const text = formatValue(header, raw);
  // Plain numbers stay unquoted so spreadsheets treat them as numbers.
  if (typeof raw === 'number' && !text.startsWith("'")) return text;
  return `"${text.replace(/"/g, '""')}"`;
}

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

/**
 * Typed cell for the XLSX export. Unlike CSV there is no locale parsing, so
 * no text marker is needed: JSON numbers stay numbers (decimals survive any
 * regional setting), strings stay text, and identifier-like numbers become
 * text so Excel does not show 1.23E+12.
 */
function toCell(header: string, raw: unknown): Cell {
  if (raw === null || raw === undefined) return '';
  if (header.toLowerCase().includes('index')) return typeof raw === 'number' ? raw : String(raw);
  if (typeof raw === 'string' && header.toLowerCase().includes('date')) {
    const p = dateParts(raw);
    // Unparseable text (e.g. "n/a") stays text rather than becoming a wrong date.
    return p ? { date: excelSerial(p.y, p.m, p.d) } : raw;
  }
  // The portal sends years as strings ("2025"); they are quantities, not identifiers.
  const lower = header.toLowerCase();
  if (typeof raw === 'string' && lower.includes('year') && !isIdentifierColumn(lower) && /^\d{1,4}$/.test(raw)) {
    return Number(raw);
  }
  // Only strings are ever dates. A column name that merely contains "date"
  // ("IsValidated", "UpdatedCount") must not turn a boolean or number into 1970-01-01.
  if (typeof raw === 'number' && Number.isFinite(raw)) return looksLikeIdentifier(raw) ? String(raw) : raw;
  if (typeof raw === 'boolean') return raw ? 'TRUE' : 'FALSE';
  if (typeof raw === 'object') return JSON.stringify(raw);
  const text = formatValue(header, raw);
  // Drop only the marker formatValue itself added, never a quote in the data.
  return text === `'${String(raw)}` ? String(raw) : text;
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

function render(rows: Row[]): string {
  if (rows.length === 0) return '';
  const headers = collectHeaders(rows);
  const lines = [headers.map((h) => `"${h.replace(/"/g, '""')}"`).join(',')];
  for (const row of rows) lines.push(headers.map((h) => escapeCell(h, row[h])).join(','));
  return lines.join('\n');
}

/** One CSV row per list record. */
export function listToCsv(rows: Row[]): string {
  return render(rows.map((r) => r ?? {}));
}

/** Arrays that are expanded into their own CSV rows rather than inlined. */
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

export function detailsToCsv(details: unknown[]): string {
  return render(detailsToRows(details));
}
