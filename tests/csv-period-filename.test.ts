import { unzipSync, strFromU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { detailsToCsv, detailsToRows, escapeCell, listToCsv } from '@/core/csv';
import { dedupeFilenames, sanitizePart } from '@/core/filename';
import { buildPeriodListRequest, periodCode, validatePeriod } from '@/core/period';
import { buildZip } from '@/core/save';

describe('csv', () => {
  it('quotes headers and text, leaves plain numbers bare', () => {
    expect(listToCsv([{ Name: 'PT "A", Tbk', Amount: 1500 }])).toBe('"Name","Amount"\n"PT ""A"", Tbk",1500');
  });

  it('protects numeric identifiers from Excel number conversion', () => {
    expect(escapeCell('SellerTIN', '0012345678901234')).toBe(`"'0012345678901234"`);
    expect(escapeCell('TaxInvoiceNumber', 4002500000001)).toBe(`"'4002500000001"`);
    expect(escapeCell('SellerTIN', 'ABC')).toBe('"ABC"');
  });

  it('keeps long identifiers as text whatever the column is called', () => {
    expect(escapeCell('Reference', 123456789012345)).toBe(`"'123456789012345"`);
    expect(escapeCell('Reference', 'REF-1')).toBe('"REF-1"');
    expect(escapeCell('SomethingElse', '123456789012')).toBe(`"'123456789012"`);
    expect(escapeCell('SomethingElse', '0012')).toBe(`"'0012"`);
    expect(escapeCell('SomethingElse', 1234567890123)).toBe(`"'1234567890123"`);
  });

  it('leaves ordinary amounts as numbers', () => {
    expect(escapeCell('TaxBase', 1500000)).toBe('1500000');
    expect(escapeCell('TaxBase', 99999999999)).toBe('99999999999');
    expect(escapeCell('Rate', 0)).toBe('0');
    expect(escapeCell('TaxBase', '1500000')).toBe('"1500000"');
  });

  it('normalises date columns', () => {
    expect(escapeCell('TaxInvoiceDate', '2025-03-07T10:00:00')).toBe('"2025-03-07"');
    expect(escapeCell('TaxInvoiceDate', 'n/a')).toBe('"n/a"');
  });

  it('leaves index columns unquoted and renders booleans', () => {
    expect(escapeCell('RowIndex', 3)).toBe('3');
    expect(escapeCell('IsActive', true)).toBe('"TRUE"');
    expect(escapeCell('Anything', null)).toBe('""');
  });

  it('unions headers across rows', () => {
    expect(listToCsv([{ a: 'x' }, { b: 'y' }])).toBe('"a","b"\n"x",""\n"","y"');
  });

  it('returns empty string for no rows', () => {
    expect(listToCsv([])).toBe('');
    expect(detailsToCsv([])).toBe('');
  });

  it('expands detail documents to one row per transaction line', () => {
    const doc = {
      Payload: {
        RecordId: 'r1',
        FormData: JSON.stringify({
          Seller: { Name: 'PT A' },
          TransactionDetailsData: { Rows: [{ Item: 'X', Price: 10 }, { Item: 'Y', Price: 20 }], FooterRow: { DownpaymentHistories: [] } },
        }),
      },
    };
    const rows = detailsToRows([doc, { Payload: { RecordId: 'r2', FormData: '{}' } }, { nope: true }]);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ RecordId: 'r1', Seller_Name: 'PT A', Row_Item: 'X', Row_Price: 10, RowIndex: 0, DocumentIndex: 0 });
    expect(rows[1]).toMatchObject({ Row_Item: 'Y', RowIndex: 1 });
    expect(rows[2]).toMatchObject({ RecordId: 'r2', DocumentIndex: 1 });
    expect(rows[0]).not.toHaveProperty('FormData');
  });

  it('skips documents with unreadable FormData', () => {
    expect(detailsToRows([{ Payload: { FormData: '{broken' } }])).toEqual([]);
  });
});

describe('period', () => {
  it('period codes', () => {
    expect(periodCode(1)).toBe('TD.00701');
    expect(periodCode(12)).toBe('TD.00712');
  });

  it('rewrites the captured request without mutating it', () => {
    const base = {
      Rows: 10,
      First: 0,
      TaxpayerAggregateIdentifier: 'tp',
      Filters: [{ PropertyName: 'TaxInvoiceYear', Value: 2024, MatchMode: 'equals' }, { PropertyName: 'Status', Value: 'APPROVED', MatchMode: 'equals' }],
    };
    const body = buildPeriodListRequest(base, { year: 2025, monthFrom: 3, monthTo: 5 });
    expect(body.Rows).toBe(0);
    expect(body.TaxpayerAggregateIdentifier).toBe('tp');
    expect(body.Filters).toEqual([
      { PropertyName: 'TaxInvoiceYear', Value: 2025, MatchMode: 'equals' },
      { PropertyName: 'Status', Value: 'APPROVED', MatchMode: 'equals' },
      { PropertyName: 'TaxInvoicePeriod', Value: ['TD.00703', 'TD.00704', 'TD.00705'], MatchMode: 'contains', CaseSensitive: true, AsString: false },
    ]);
    expect(base.Rows).toBe(10);
    expect(base.Filters).toHaveLength(2);
  });

  it('refuses to guess when the period is filtered through an unknown field', () => {
    const base = { Rows: 10, Filters: [{ PropertyName: 'TaxPeriodMonth', Value: 1, MatchMode: 'equals' }] };
    expect(() => buildPeriodListRequest(base, { year: 2025, monthFrom: 1, monthTo: 12 })).toThrow(/TaxPeriodMonth/);
  });

  it('refuses when the request carries no filter list', () => {
    expect(() => buildPeriodListRequest({ Rows: 10 }, { year: 2025, monthFrom: 1, monthTo: 12 })).toThrow(/filter/);
  });

  it('validates', () => {
    const now = new Date('2026-06-01');
    expect(validatePeriod({ year: 2026, monthFrom: 1, monthTo: 12 }, now)).toBeNull();
    expect(validatePeriod({ year: 2027, monthFrom: 1, monthTo: 1 }, now)).toBeNull();
    expect(validatePeriod({ year: 2028, monthFrom: 1, monthTo: 1 }, now)).toMatch(/Tahun/);
    expect(validatePeriod({ year: 2019, monthFrom: 1, monthTo: 1 }, now)).toMatch(/Tahun/);
    expect(validatePeriod({ year: 2025, monthFrom: 5, monthTo: 2 }, now)).toMatch(/Dari/);
    expect(validatePeriod({ year: 2025, monthFrom: 0, monthTo: 2 }, now)).toMatch(/Bulan/);
  });
});

describe('filenames & zip', () => {
  it('sanitises like the original', () => {
    expect(sanitizePart(' 04.002-25/0001 ')).toBe('04002-250001');
    expect(sanitizePart('--a--b--')).toBe('a-b');
    expect(sanitizePart(undefined)).toBe('');
  });

  it('dedupes case-insensitively', () => {
    expect(dedupeFilenames(['a.pdf', 'A.pdf', 'b.pdf', 'a.pdf'])).toEqual(['a.pdf', 'A (2).pdf', 'b.pdf', 'a (3).pdf']);
  });

  it('builds a zip whose duplicate names do not overwrite each other', () => {
    const zip = buildZip([
      { name: 'x.pdf', bytes: new TextEncoder().encode('one') },
      { name: 'x.pdf', bytes: new TextEncoder().encode('two') },
    ]);
    const files = unzipSync(zip);
    expect(Object.keys(files).sort()).toEqual(['x (2).pdf', 'x.pdf']);
    expect(strFromU8(files['x (2).pdf']!)).toBe('two');
  });
});
