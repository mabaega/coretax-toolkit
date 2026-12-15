import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { detailsToTable, listToTable } from '@/core/csv';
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
    expect(t.rows[0]).toEqual(['2025-03-07', 'TRUE', '', 3]);
  });

  it('does not strip a quote that is part of the data', () => {
    expect(listToTable([{ Name: "'quoted" }]).rows[0]).toEqual(["'quoted"]);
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
