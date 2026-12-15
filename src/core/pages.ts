import { apiPath, CORETAX_ORIGIN, PORTAL_API_PREFIX, type Portal } from './endpoints';
import { buildFilename } from './filename';
import type { ColumnSpec } from './table';
import type { CoreTaxRow, ListRequestBody } from './types';

export { CORETAX_ORIGIN, type Portal };

/**
 * Registry of every CoreTax page the extension supports.
 *
 * Everything that differs between pages lives here, as data, so that adding
 * a page (or fixing an endpoint after a portal change) is a one-place edit.
 * The old code spread this knowledge across four `switch` statements per
 * extension, which is how the BP26 filename bug slipped in.
 */

const EINVOICE_API = `${CORETAX_ORIGIN}/einvoiceportal/api`;
const EBUPOT_API = `${CORETAX_ORIGIN}/withholdingslipsportal/api`;

export type PageId =
  | 'input-tax'
  | 'input-return'
  | 'output-tax'
  | 'output-return'
  | 'ebupot-bpu'
  | 'ebupot-bpnr'
  | 'ebupot-bp21'
  | 'ebupot-bp26'
  | 'ebupot-sp'
  | 'ebupot-cy';

/** Field that uniquely identifies a row as it is shown in the table. */
export type KeyField = 'TaxInvoiceNumber' | 'ReturnNumber' | 'WithholdingSlipsNumber';

export interface PdfSpec {
  endpoint: string;
  /** Value of the `x-dgt-code` header the portal sends for this module. */
  dgtCode: string;
  buildPayload(row: CoreTaxRow): Record<string, unknown>;
  filename(row: CoreTaxRow): string;
}

export interface DetailSpec {
  endpoint: string;
  buildBody(row: CoreTaxRow, listBody: ListRequestBody | null): Record<string, unknown>;
}

export interface PageDef {
  id: PageId;
  /** Indonesian label shown in the UI. */
  label: string;
  portal: Portal;
  /** URL path segment(s) identifying the page, e.g. `ebupotbpu/issued`. */
  route: string;
  /** Substring of the list API path, used to recognise this page's list call. */
  listPathHint: string;
  keyField: KeyField;
  /** Table column that shows `keyField`; a hint only, see selection.ts. */
  keyColumnIndex: number;
  /** Prefix for raw-export file names. */
  exportPrefix: string;
  pdf: PdfSpec;
  /** Per-document detail endpoint; only e-Faktur pages have one. */
  detail?: DetailSpec;
  /**
   * Columns of the "Ringkas" Excel export, for pages whose field names have
   * been checked against a real export. Pages without it export every column.
   */
  columns?: { list: ColumnSpec[]; detail?: ColumnSpec[] };
}

// ---------------------------------------------------------------------------
// e-Faktur (einvoiceportal)
// ---------------------------------------------------------------------------

/**
 * "Ringkas" columns for e-Faktur Pajak Masukan. Field names come from a real
 * export (list: `inputinvoice/list`; detail: `inputinvoice/view`, flattened to
 * one row per transaction line, see `detailsToRows`).
 */
const INPUT_TAX_COLUMNS: NonNullable<PageDef['columns']> = {
  list: [
    { key: 'TaxInvoiceNumber', label: 'Nomor Faktur', width: 22 },
    { key: 'TaxInvoiceDate', label: 'Tanggal Faktur', kind: 'date', width: 15 },
    { key: 'TaxInvoicePeriod', label: 'Masa Pajak', kind: 'month', width: 12 },
    { key: 'TaxInvoiceYear', label: 'Tahun Pajak', kind: 'int', width: 12 },
    { key: 'SellerTIN', label: 'NPWP Penjual', width: 20 },
    { key: 'SellerTaxpayerName', label: 'Nama Penjual', width: 36 },
    { key: 'Reference', label: 'Referensi', width: 30 },
    { key: 'SellingPrice', label: 'Harga Jual', kind: 'money', width: 18 },
    { key: 'OtherTaxBase', label: 'DPP Nilai Lain', kind: 'money', width: 18 },
    { key: 'VAT', label: 'PPN', kind: 'money', width: 16 },
    { key: 'STLG', label: 'PPnBM', kind: 'money', width: 14 },
    { key: 'TaxInvoiceStatus', label: 'Status', width: 12 },
  ],
  detail: [
    { key: 'TaxInvoiceNumber', label: 'Nomor Faktur', width: 22 },
    { key: 'TaxInvoiceDate', label: 'Tanggal Faktur', kind: 'date', width: 15 },
    { key: 'SellerTIN', label: 'NPWP Penjual', width: 20 },
    { key: 'SellerName', label: 'Nama Penjual', width: 36 },
    { key: 'TransactionDocumentData_Reference', label: 'Referensi', width: 30 },
    { key: 'RowIndex', label: 'No.', kind: 'index', width: 6 },
    { key: 'Row_Type', label: 'Jenis', map: { GOODS: 'Barang', SERVICES: 'Jasa' }, width: 10 },
    { key: 'Row_Code', label: 'Kode Barang/Jasa', width: 16 },
    { key: 'Row_Name', label: 'Nama Barang/Jasa', width: 40 },
    { key: 'Row_Quantity', label: 'Kuantitas', kind: 'number', width: 11 },
    { key: 'Row_UnitPrice', label: 'Harga Satuan', kind: 'money', width: 18 },
    { key: 'Row_Discount', label: 'Diskon', kind: 'money', width: 14 },
    { key: 'Row_TotalPrice', label: 'Harga Jual', kind: 'money', width: 18 },
    { key: 'Row_OtherTaxBase', label: 'DPP Nilai Lain', kind: 'money', width: 18 },
    { key: 'Row_VATRate', label: 'Tarif PPN', kind: 'percent', width: 11 },
    { key: 'Row_VAT', label: 'PPN', kind: 'money', width: 16 },
    { key: 'Row_STLG', label: 'PPnBM', kind: 'money', width: 14 },
  ],
};

type EInvoiceMenuType = 'Input' | 'InputReturn' | 'Outgoing' | 'OutgoingReturn';

interface EInvoiceOptions {
  id: PageId;
  label: string;
  route: string;
  listPath: string;
  menuType: EInvoiceMenuType;
  keyField: 'TaxInvoiceNumber' | 'ReturnNumber';
  keyColumnIndex: number;
  /** Which side of the transaction owns the document. */
  taxpayerField: 'BuyerTaxpayerAggregateIdentifier' | 'SellerTaxpayerAggregateIdentifier';
  pdfPrefix: string;
  exportPrefix: string;
  detailPath: string;
  columns?: PageDef['columns'];
}

function einvoicePage(o: EInvoiceOptions): PageDef {
  const isReturn = o.keyField === 'ReturnNumber';
  return {
    id: o.id,
    label: o.label,
    portal: 'einvoice',
    route: o.route,
    listPathHint: o.listPath,
    keyField: o.keyField,
    keyColumnIndex: o.keyColumnIndex,
    exportPrefix: o.exportPrefix,
    columns: o.columns,
    pdf: {
      endpoint: `${EINVOICE_API}/DownloadInvoice/download-invoice-document`,
      dgtCode: 'yAQAAA==',
      buildPayload: (row) => ({
        EInvoiceRecordIdentifier: row.RecordId,
        EInvoiceAggregateIdentifier: row.AggregateIdentifier,
        DocumentAggregateIdentifier: row.DocumentFormAggregateIdentifier,
        TaxpayerAggregateIdentifier: row[o.taxpayerField],
        LetterNumber: row[o.keyField],
        DocumentDate: row.LastUpdatedDate,
        EInvoiceMenuType: o.menuType,
        TaxInvoiceStatus: 'APPROVED',
      }),
      filename: (row) =>
        buildFilename(o.pdfPrefix, [row.RecordId, row.SellerTIN, row[o.keyField], row.BuyerTIN], 'pdf'),
    },
    detail: {
      endpoint: `${EINVOICE_API}/${o.detailPath}`,
      buildBody: (row, listBody) => ({
        RecordIdentifier: row.RecordId,
        TaxpayerAggregateIdentifier: listBody?.TaxpayerAggregateIdentifier,
        ...(isReturn ? {} : { EinvoiceVATStatus: 'VAT_VAT' }),
      }),
    },
  };
}

// ---------------------------------------------------------------------------
// e-Bupot (withholdingslipsportal)
// ---------------------------------------------------------------------------

interface EBupotOptions {
  id: PageId;
  label: string;
  /** Lower-case slug used in the route and list path, e.g. `ebupotbpu`. */
  slug: string;
  pdfPrefix: string;
}

function ebupotPage(o: EBupotOptions): PageDef {
  return {
    id: o.id,
    label: o.label,
    portal: 'ebupot',
    route: `${o.slug}/issued`,
    listPathHint: `/withholdingslipsportal/api/get${o.slug}issued`,
    keyField: 'WithholdingSlipsNumber',
    keyColumnIndex: 3,
    exportPrefix: o.slug,
    pdf: {
      endpoint: `${EBUPOT_API}/DownloadWithholdingSlips/download-invoice-document`,
      dgtCode: 'QAsAAA==',
      buildPayload: (row) => ({
        DocumentAggregateIdentifier: row.DocumentFormAggregateIdentifier,
        DocumentDate: row.LastUpdatedDate,
        EbupotType: o.slug.toUpperCase(),
        TaxIdentificationNumber: row.TaxIdentificationNumber,
        TaxpayerAggregateIdentifier: row.TaxpayerAggregateIdentifier,
        WithholdingSlipsAggregateIdentifier: row.WithholdingslipsAggregateIdentifier,
        WithholdingSlipsRecordIdentifier: row.RecordId,
      }),
      filename: (row) => buildFilename(o.pdfPrefix, [row.WithholdingSlipsNumber], 'pdf'),
    },
  };
}

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

export const PAGES: readonly PageDef[] = [
  einvoicePage({
    id: 'input-tax',
    label: 'e-Faktur Pajak Masukan',
    route: 'input-tax',
    listPath: '/einvoiceportal/api/inputinvoice/list',
    menuType: 'Input',
    keyField: 'TaxInvoiceNumber',
    keyColumnIndex: 4,
    taxpayerField: 'BuyerTaxpayerAggregateIdentifier',
    pdfPrefix: 'InputTaxInvoice',
    exportPrefix: 'InputTax',
    detailPath: 'inputinvoice/view',
    columns: INPUT_TAX_COLUMNS,
  }),
  einvoicePage({
    id: 'input-return',
    label: 'e-Faktur Retur Pajak Masukan',
    route: 'input-return',
    listPath: '/einvoiceportal/api/inputinvoicereturn/list',
    menuType: 'InputReturn',
    keyField: 'ReturnNumber',
    keyColumnIndex: 6,
    taxpayerField: 'BuyerTaxpayerAggregateIdentifier',
    pdfPrefix: 'RECEIPT',
    exportPrefix: 'InputReturn',
    detailPath: 'inputreturn/view',
  }),
  einvoicePage({
    id: 'output-tax',
    label: 'e-Faktur Pajak Keluaran',
    route: 'output-tax',
    listPath: '/einvoiceportal/api/outgoinginvoice/list',
    menuType: 'Outgoing',
    keyField: 'TaxInvoiceNumber',
    keyColumnIndex: 5,
    taxpayerField: 'SellerTaxpayerAggregateIdentifier',
    pdfPrefix: 'OutputTaxInvoice',
    exportPrefix: 'OutputTax',
    detailPath: 'outputinvoice/view',
  }),
  einvoicePage({
    id: 'output-return',
    label: 'e-Faktur Retur Pajak Keluaran',
    route: 'output-return',
    listPath: '/einvoiceportal/api/outgoinginvoicereturn/list',
    menuType: 'OutgoingReturn',
    keyField: 'ReturnNumber',
    keyColumnIndex: 6,
    taxpayerField: 'SellerTaxpayerAggregateIdentifier',
    pdfPrefix: 'OutputReturnInvoice',
    exportPrefix: 'OutputReturn',
    detailPath: 'outputreturn/view',
  }),
  ebupotPage({ id: 'ebupot-bpu', label: 'e-Bupot Unifikasi (BPU)', slug: 'ebupotbpu', pdfPrefix: 'M_01-DOC001_SPT_Unifikasi_BPU' }),
  ebupotPage({ id: 'ebupot-bpnr', label: 'e-Bupot BPNR', slug: 'ebupotbpnr', pdfPrefix: 'ebupotbpnr' }),
  ebupotPage({ id: 'ebupot-bp21', label: 'e-Bupot PPh 21 (BP21)', slug: 'ebupotbp21', pdfPrefix: 'M_01-DOC002_Ebupot_2126_BP21' }),
  ebupotPage({ id: 'ebupot-bp26', label: 'e-Bupot PPh 26 (BP26)', slug: 'ebupotbp26', pdfPrefix: 'M_01-DOC003_Ebupot_2126_BP26' }),
  ebupotPage({ id: 'ebupot-sp', label: 'e-Bupot SP', slug: 'ebupotsp', pdfPrefix: 'ebupotsp' }),
  ebupotPage({ id: 'ebupot-cy', label: 'e-Bupot CY', slug: 'ebupotcy', pdfPrefix: 'ebupotcy' }),
];

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Resolve the page for a URL. Matches on whole path segments of the pathname
 * and the hash (in case the portal switches to hash routing), so `input-tax`
 * does not accidentally match `input-tax-history` and query strings do not
 * break detection (the old raw-data extension used `href.endsWith`).
 */
export function resolvePage(href: string): PageDef | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.origin !== CORETAX_ORIGIN) return null;

  const haystack = `${url.pathname}${url.hash.replace(/^#/, '/')}`.toLowerCase().replace(/\/+$/, '');
  for (const page of PAGES) {
    const pattern = new RegExp(`(^|/)${escapeRegExp(page.route)}(/|$)`);
    if (pattern.test(haystack)) return page;
  }
  return null;
}

const matchesHint = (page: PageDef, path: string) => path.includes(page.listPathHint.toLowerCase());

/** Is `url` this page's own list request (as opposed to a lookup/dropdown call)? */
export function isListUrlFor(page: PageDef, url: string): boolean {
  const path = apiPath(url);
  if (!path) return false;
  if (matchesHint(page, path)) return true;
  // Fallback that mirrors the old raw-data extension, which worked on all
  // ten pages: any `.../list` call under the page's portal API. A URL that is
  // known to belong to another page is excluded, otherwise right after
  // navigating from "Pajak Masukan" to "Pajak Keluaran" the previous page's
  // rows would be offered for download.
  return (
    path.includes(PORTAL_API_PREFIX[page.portal]) &&
    /\/list$/.test(path) &&
    !PAGES.some((other) => other !== page && matchesHint(other, path))
  );
}

export function rowKey(page: PageDef, row: CoreTaxRow): string | null {
  const value = row[page.keyField];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}
