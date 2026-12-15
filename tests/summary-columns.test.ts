import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { PAGES } from '@/core/pages';
import { detailsToTable, excelSerial, listToTable } from '@/core/table';
import { tableToXlsx } from '@/core/xlsx';

const inputTax = PAGES.find((p) => p.id === 'input-tax')!;
const columns = inputTax.columns!;

// Same shape as the real `inputinvoice/list` record, with invented values.
const listRow = {
  SellerTIN: '0011122233344000',
  SellerTaxpayerName: 'PT CONTOH "A" & <B>',
  TaxInvoiceNumber: '04002500000001',
  TaxInvoiceDate: '2025-01-14T00:00:00+07:00',
  TaxInvoicePeriod: 'TD.00701',
  TaxInvoiceYear: '2025',
  TaxInvoiceStatus: 'APPROVED',
  SellingPrice: 1000000,
  OtherTaxBase: 916667,
  VAT: 110000,
  STLG: 0,
  Reference: 'INV/2025/001',
  ESignStatus: null,
  SellerLastUpdatedDate: '0001-01-01T00:00:00',
};

// Same shape as the real `inputinvoice/view` response, with invented values.
const detailDoc = {
  Payload: {
    RecordId: 'r1',
    SellerTIN: '0011122233344000',
    SellerName: 'PT CONTOH',
    TaxInvoiceNumber: '04002500000001',
    TaxInvoiceDate: '2025-01-14T00:00:00+07:00',
    FormData: JSON.stringify({
      TransactionDocumentData: { Reference: 'INV/2025/001', Year: '2025', Period: 'TD.00701' },
      TransactionDetailsData: {
        Rows: [
          { Type: 'SERVICES', Code: '000000', Name: 'Lisensi', Quantity: 1, UnitPrice: 1000000, Discount: 0, TotalPrice: 1000000, VATRate: 0.12, OtherTaxBase: 916667, VAT: 110000, STLG: 0 },
          { Type: 'GOODS', Code: '870800', Name: 'Material', Quantity: 2.5, UnitPrice: 10, Discount: 1, TotalPrice: 24, VATRate: 0.11, OtherTaxBase: 22, VAT: 3, STLG: 0 },
        ],
        FooterRow: { VATTotal: 110003, DownpaymentHistories: [] },
      },
    }),
  },
};

describe('summary columns', () => {
  it('shows the chosen columns, labelled, in order', () => {
    const t = listToTable([listRow], columns.list);
    expect(t.headers).toEqual([
      'Nomor Faktur', 'Tanggal Faktur', 'Masa Pajak', 'Tahun Pajak', 'NPWP Penjual', 'Nama Penjual',
      'Referensi', 'Harga Jual', 'DPP Nilai Lain', 'PPN', 'PPnBM', 'Status',
    ]);
    expect(t.rows[0]).toEqual([
      '04002500000001',
      { date: excelSerial(2025, 1, 14) },
      1,
      2025,
      '0011122233344000',
      'PT CONTOH "A" & <B>',
      'INV/2025/001',
      { num: 1000000, fmt: 'money' },
      { num: 916667, fmt: 'money' },
      { num: 110000, fmt: 'money' },
      { num: 0, fmt: 'money' },
      'APPROVED',
    ]);
    expect(t.widths).toHaveLength(12);
  });

  it('finds every detail column in a document shaped like the real one', () => {
    const t = detailsToTable([detailDoc], columns.detail);
    expect(t.rows).toHaveLength(2);
    expect(t.headers).toContain('Nama Barang/Jasa');
    // No column may be empty on both lines: that would mean a wrong key.
    t.headers.forEach((h, c) => {
      expect(t.rows.some((r) => r[c] !== ''), `column "${h}" is empty`).toBe(true);
    });
    const col = (name: string) => t.headers.indexOf(name);
    expect(t.rows[0]![col('No.')]).toBe(1);
    expect(t.rows[1]![col('No.')]).toBe(2);
    expect(t.rows[0]![col('Jenis')]).toBe('Jasa');
    expect(t.rows[1]![col('Jenis')]).toBe('Barang');
    expect(t.rows[1]![col('Kuantitas')]).toBe(2.5);
    expect(t.rows[0]![col('Tarif PPN')]).toEqual({ num: 0.12, fmt: 'percent' });
    expect(t.rows[0]![col('Referensi')]).toBe('INV/2025/001');
  });

  it('every list key exists in a real-shaped record', () => {
    const missing = columns.list.filter((c) => !(c.key in listRow)).map((c) => c.key);
    expect(missing).toEqual([]);
  });

  it('keeps values that do not fit their kind as text instead of guessing', () => {
    const t = listToTable(
      [{ TaxInvoiceDate: 'n/a', TaxInvoicePeriod: 'XX', SellingPrice: 'abc', TaxInvoiceYear: '20x5' }],
      columns.list.filter((c) => ['TaxInvoiceDate', 'TaxInvoicePeriod', 'SellingPrice', 'TaxInvoiceYear'].includes(c.key)),
    );
    expect(t.rows[0]).toEqual(['n/a', 'XX', '20x5', 'abc']);
  });

  it('leaves empty values empty', () => {
    const t = listToTable([{ SellingPrice: null, Reference: '' }], columns.list.filter((c) => ['SellingPrice', 'Reference'].includes(c.key)));
    expect(t.rows[0]).toEqual(['', '']);
  });
});

describe('dates are read as written, not shifted by the computer time zone', () => {
  it('never builds a Date from the text, so no time zone can move the day', () => {
    const RealDate = Date;
    // Statics such as Date.UTC keep working; only `new Date(...)` is forbidden.
    globalThis.Date = new Proxy(RealDate, {
      construct() {
        throw new Error('new Date() must not be used to read a portal date');
      },
    });
    try {
      const t = listToTable([{ TaxInvoiceDate: '2025-01-14T00:00:00+07:00' }]);
      expect(t.rows[0]).toEqual([{ date: excelSerial(2025, 1, 14) }]);
      const s = listToTable([{ TaxInvoiceDate: '2025-12-31T23:59:59-08:00' }], [{ key: 'TaxInvoiceDate', label: 'T', kind: 'date' }]);
      expect(s.rows[0]).toEqual([{ date: excelSerial(2025, 12, 31) }]);
    } finally {
      globalThis.Date = RealDate;
    }
  });

  it('treats the .NET "unset" date as empty and non-ISO text as text', () => {
    const t = listToTable([{ SellerLastUpdatedDate: '0001-01-01T00:00:00', LastUpdatedBy: 'Agus 1', CreatedDate: 'n/a' }]);
    expect(t.rows[0]).toEqual(['', 'Agus 1', 'n/a']);
  });
});

describe('summary formatting in the workbook', () => {
  it('writes money and percent cells with their number formats and column widths', () => {
    const t = detailsToTable([detailDoc], columns.detail);
    const files = unzipSync(tableToXlsx(t));
    const sheet = strFromU8(files['xl/worksheets/sheet1.xml'] as Uint8Array);
    expect(sheet).toContain('<cols><col min="1" max="1" width="22" customWidth="1"/>');
    expect(sheet).toMatch(/<c r="\w+2" s="3"><v>1000000<\/v><\/c>/); // money
    expect(sheet).toMatch(/<c r="\w+2" s="4"><v>0.12<\/v><\/c>/); // percent
    const styles = strFromU8(files['xl/styles.xml'] as Uint8Array);
    expect(styles).toContain('<cellXfs count="5">');
    expect(styles).toContain('numFmtId="4"');
    expect(styles).toContain('numFmtId="10"');
    const doc = new DOMParser().parseFromString(sheet, 'application/xml');
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
  });
});
