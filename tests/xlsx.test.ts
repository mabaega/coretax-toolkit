import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { detailsToTable, excelSerial, listToTable } from '@/core/table';
import { columnName, stripInvalidXml, tableToXlsx } from '@/core/xlsx';

const sheetOf = (bytes: Uint8Array): string => strFromU8(unzipSync(bytes)['xl/worksheets/sheet1.xml'] as Uint8Array);

describe('listToTable', () => {
  it('keeps decimals as numbers and identifiers as text, without a marker', () => {
    const t = listToTable([
      { SellerTIN: '0012345678901234', TaxInvoiceNumber: 4002500000001, Reference: 123456789012345, TaxBase: 1500.5, Rate: 12, Name: 'PT A' },
    ]);
    expect(t.headers).toEqual(['SellerTIN', 'TaxInvoiceNumber', 'Reference', 'TaxBase', 'Rate', 'Name']);
    expect(t.rows[0]).toEqual(['0012345678901234', '4002500000001', '123456789012345', 1500.5, 12, 'PT A']);
  });

  it('normalises dates, renders booleans and nulls, and keeps index columns numeric', () => {
    const t = listToTable([{ TaxInvoiceDate: '2025-03-07T10:00:00', IsActive: true, Note: null, RowIndex: 3 }]);
    expect(t.rows[0]).toEqual([{ date: 45723 }, 'TRUE', '', 3]);
  });

  it('writes dates as real Excel dates and leaves unparseable text alone', () => {
    expect(excelSerial(1900, 3, 1)).toBe(61);
    expect(excelSerial(2025, 3, 7)).toBe(45723);
    expect(excelSerial(2024, 2, 29)).toBe(45351);
    const t = listToTable([{ TaxInvoiceDate: 'n/a' }, { TaxInvoiceDate: '2025-12-31T23:59:59' }]);
    expect(t.rows).toEqual([['n/a'], [{ date: excelSerial(2025, 12, 31) }]]);
  });

  it('turns year strings into numbers, but only in year columns', () => {
    const t = listToTable([{ TaxInvoiceYear: '2025', FiscalYear: 2025, YearCode: '2025', Name: '2025', YearNote: 'FY2025' }]);
    expect(t.rows[0]).toEqual([2025, 2025, '2025', '2025', 'FY2025']);
  });

  it('ignores non-string values in a column whose name merely contains "date"', () => {
    const t = listToTable([{ UpdatedCount: 12, IsValidated: true }]);
    expect(t.rows[0]).toEqual([12, 'TRUE']);
  });

  it('does not strip a quote that is part of the data', () => {
    expect(listToTable([{ Name: "'quoted" }]).rows[0]).toEqual(["'quoted"]);
  });

  it('unions headers across rows', () => {
    expect(listToTable([{ a: 'x' }, { b: 'y' }])).toEqual({ headers: ['a', 'b'], rows: [['x', ''], ['', 'y']] });
  });

  it('is empty for no rows', () => {
    expect(listToTable([])).toEqual({ headers: [], rows: [] });
    expect(detailsToTable([])).toEqual({ headers: [], rows: [] });
  });
});

describe('tableToXlsx', () => {
  it('names columns like a spreadsheet', () => {
    expect([0, 25, 26, 27, 701, 702].map(columnName)).toEqual(['A', 'Z', 'AA', 'AB', 'ZZ', 'AAA']);
  });

  it('writes numbers with a dot decimal and text as strings', () => {
    const xml = sheetOf(tableToXlsx({ headers: ['Ref', 'Base'], rows: [['0012', 1500.5]] }));
    expect(xml).toContain('<c r="B2"><v>1500.5</v></c>');
    expect(xml).toContain('<c r="A2" t="inlineStr"><is><t xml:space="preserve">0012</t></is></c>');
    expect(xml).toContain('<autoFilter ref="A1:B2"/>');
  });

  it('writes a date cell with the ISO date style', () => {
    const files = unzipSync(tableToXlsx({ headers: ['D'], rows: [[{ date: 45723 }]] }));
    expect(strFromU8(files['xl/worksheets/sheet1.xml'] as Uint8Array)).toContain('<c r="A2" s="2"><v>45723</v></c>');
    expect(strFromU8(files['xl/styles.xml'] as Uint8Array)).toContain('formatCode="yyyy\\-mm\\-dd"');
  });

  it('escapes markup and drops characters XML forbids', () => {
    const xml = sheetOf(tableToXlsx({ headers: ['H'], rows: [['a<b>&"c"\u0001']] }));
    expect(xml).toContain('a&lt;b&gt;&amp;&quot;c&quot;');
    expect(xml).not.toContain('\u0001');
  });

  it('strips the noncharacters XML forbids', () => {
    expect(stripInvalidXml(`a${String.fromCharCode(0xfffe)}b${String.fromCharCode(0xffff)}c\u0001d`)).toBe('abcd');
  });

  it('produces well-formed XML in every part', () => {
    const files = unzipSync(tableToXlsx({ headers: ['A'], rows: [['x', 1]] }));
    expect(Object.keys(files).sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/workbook.xml',
      'xl/worksheets/sheet1.xml',
    ]);
    for (const [name, data] of Object.entries(files)) {
      const doc = new DOMParser().parseFromString(strFromU8(data), 'application/xml');
      expect(doc.getElementsByTagName('parsererror'), name).toHaveLength(0);
    }
  });

  it('refuses sheets that Excel cannot hold', () => {
    const tooMany = { headers: ['A'], rows: new Array<string[]>(1_048_576).fill(['x']) };
    expect(() => tableToXlsx(tooMany)).toThrow(/Terlalu banyak baris/);
  });

  it('writes an empty workbook for no data', () => {
    expect(sheetOf(tableToXlsx({ headers: [], rows: [] }))).toContain('<sheetData></sheetData>');
  });
});
