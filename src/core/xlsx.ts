import { strToU8, zipSync } from 'fflate';
import type { Cell, Table } from './table';

/**
 * Minimal XLSX writer (one sheet, bold frozen header row, auto-filter).
 *
 * Why XLSX at all: a CSV carries no types, so Excel decides what "1500.5"
 * means from the Windows regional settings. On an Indonesian system the dot
 * is a thousands separator, so decimals silently turn into other numbers.
 * An XLSX stores `<v>1500.5</v>` as a number in a locale-independent form,
 * and text cells stay text (no leading-apostrophe workaround).
 */

const MAX_ROWS = 1_048_575; // Excel's 1,048,576 minus the header row
const MAX_COLS = 16_384;
const MAX_CELL_CHARS = 32_767;

/**
 * Remove what XML 1.0 forbids: control characters other than tab, LF and CR,
 * plus the noncharacters U+FFFE and U+FFFF.
 *
 * Deliberately numeric comparisons, not a regex or a string: any literal
 * containing those two noncharacters (even `String.fromCharCode(0xfffe)`,
 * which the minifier folds) ends up as raw characters in the bundle, and
 * Chrome then refuses to load the script ("isn't UTF-8 encoded").
 */
export function stripInvalidXml(s: string): string {
  let out = '';
  let from = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if ((c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) || c === 0xfffe || c === 0xffff) {
      out += s.slice(from, i);
      from = i + 1;
    }
  }
  return out + s.slice(from);
}

const escapeXml = (s: string): string =>
  stripInvalidXml(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** 0 -> A, 25 -> Z, 26 -> AA ... */
export function columnName(index: number): string {
  let n = index + 1;
  let name = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    name = String.fromCharCode(65 + rem) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

const STYLE_HEADER = 1;
const STYLE_DATE = 2;
const STYLE_MONEY = 3;
const STYLE_PERCENT = 4;

function cell(ref: string, value: Cell, style = 0): string {
  if (typeof value === 'object') {
    if ('date' in value) return `<c r="${ref}" s="${STYLE_DATE}"><v>${value.date}</v></c>`;
    const s = value.fmt === 'percent' ? STYLE_PERCENT : STYLE_MONEY;
    return `<c r="${ref}" s="${s}"><v>${value.num}</v></c>`;
  }
  const s = style ? ` s="${style}"` : '';
  if (typeof value === 'number') return `<c r="${ref}"${s}><v>${value}</v></c>`;
  const text = escapeXml(value.length > MAX_CELL_CHARS ? value.slice(0, MAX_CELL_CHARS) : value);
  return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${text}</t></is></c>`;
}

const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

function sheetXml(table: Table): string {
  const { headers, rows, widths } = table;
  const rowXml: string[] = [];
  if (headers.length > 0) {
    rowXml.push(`<row r="1">${headers.map((h, c) => cell(`${columnName(c)}1`, h, STYLE_HEADER)).join('')}</row>`);
  }
  rows.forEach((row, r) => {
    const n = r + 2;
    rowXml.push(`<row r="${n}">${row.map((v, c) => cell(`${columnName(c)}${n}`, v)).join('')}</row>`);
  });
  const last = `${columnName(Math.max(headers.length, 1) - 1)}${rows.length + 1}`;
  return (
    `${XML}<worksheet xmlns="${NS}">` +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    '<sheetFormatPr defaultRowHeight="15"/>' +
    (widths && widths.length > 0
      ? `<cols>${widths
          .map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${Math.max(4, Math.min(w, 80))}" customWidth="1"/>`)
          .join('')}</cols>`
      : '') +
    `<sheetData>${rowXml.join('')}</sheetData>` +
    (headers.length > 0 ? `<autoFilter ref="A1:${last}"/>` : '') +
    '</worksheet>'
  );
}

const STYLES =
  `${XML}<styleSheet xmlns="${NS}">` +
  // A fixed ISO-style format code: it displays the same under any regional setting.
  '<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/></numFmts>' +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  // Built-in formats: 4 = #,##0.00 (grouping follows the viewer's locale), 10 = 0.00%
  '<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  '</styleSheet>';

const CONTENT_TYPES =
  `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/>' +
  '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
  '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
  '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
  '</Types>';

const ROOT_RELS =
  `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
  '</Relationships>';

const WORKBOOK =
  `${XML}<workbook xmlns="${NS}" xmlns:r="${REL_NS}">` +
  '<sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>';

const WORKBOOK_RELS =
  `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
  '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
  '</Relationships>';

export function tableToXlsx(table: Table): Uint8Array {
  if (table.rows.length > MAX_ROWS) {
    throw new Error('Terlalu banyak baris untuk satu sheet Excel. Gunakan format JSON.');
  }
  if (table.headers.length > MAX_COLS) {
    throw new Error('Terlalu banyak kolom untuk satu sheet Excel. Gunakan format JSON.');
  }
  return zipSync({
    '[Content_Types].xml': strToU8(CONTENT_TYPES),
    '_rels/.rels': strToU8(ROOT_RELS),
    'xl/workbook.xml': strToU8(WORKBOOK),
    'xl/_rels/workbook.xml.rels': strToU8(WORKBOOK_RELS),
    'xl/styles.xml': strToU8(STYLES),
    'xl/worksheets/sheet1.xml': strToU8(sheetXml(table)),
  });
}
