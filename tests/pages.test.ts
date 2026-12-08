import { describe, expect, it } from 'vitest';
import { isListUrlFor, PAGES, resolvePage, rowKey, type PageId } from '@/core/pages';

const BASE = 'https://coretaxdjp.pajak.go.id';
const byId = (id: PageId) => PAGES.find((p) => p.id === id)!;

describe('resolvePage', () => {
  it.each([
    ['/e-invoice-portal/id-ID/input-tax', 'input-tax'],
    ['/e-invoice-portal/id-ID/input-return', 'input-return'],
    ['/e-invoice-portal/id-ID/output-tax', 'output-tax'],
    ['/e-invoice-portal/id-ID/output-return', 'output-return'],
    ['/withholding-slips-portal/id-ID/ebupotbpu/issued', 'ebupot-bpu'],
    ['/withholding-slips-portal/id-ID/ebupotbpnr/issued', 'ebupot-bpnr'],
    ['/withholding-slips-portal/id-ID/ebupotbp21/issued', 'ebupot-bp21'],
    ['/withholding-slips-portal/id-ID/ebupotbp26/issued', 'ebupot-bp26'],
    ['/withholding-slips-portal/id-ID/ebupotsp/issued', 'ebupot-sp'],
    ['/withholding-slips-portal/id-ID/ebupotcy/issued', 'ebupot-cy'],
  ])('%s -> %s', (path, id) => {
    expect(resolvePage(BASE + path)?.id).toBe(id);
  });

  it('ignores query strings, trailing slashes and case', () => {
    expect(resolvePage(`${BASE}/x/Output-Tax/?page=2#top`)?.id).toBe('output-tax');
  });

  it('supports hash routing', () => {
    expect(resolvePage(`${BASE}/#/x/input-tax`)?.id).toBe('input-tax');
  });

  it('matches whole path segments only', () => {
    expect(resolvePage(`${BASE}/x/input-tax-history`)).toBeNull();
    expect(resolvePage(`${BASE}/x/ebupotbpu/draft`)).toBeNull();
  });

  it('rejects other origins and garbage', () => {
    expect(resolvePage('https://evil.example/input-tax')).toBeNull();
    expect(resolvePage('not a url')).toBeNull();
  });

  it('does not confuse BP21 with BP26', () => {
    expect(resolvePage(`${BASE}/x/ebupotbp26/issued`)?.id).toBe('ebupot-bp26');
  });
});

describe('PDF payloads', () => {
  const einvoiceRow = {
    RecordId: 'rec-1',
    AggregateIdentifier: 'agg-1',
    DocumentFormAggregateIdentifier: 'doc-1',
    BuyerTaxpayerAggregateIdentifier: 'buyer-1',
    SellerTaxpayerAggregateIdentifier: 'seller-1',
    TaxInvoiceNumber: '04002500000001',
    ReturnNumber: 'RET-01',
    LastUpdatedDate: '2025-08-01T00:00:00',
    SellerTIN: '0123456789012345',
    BuyerTIN: '9876543210987654',
  };

  it('input tax uses the buyer as taxpayer and the invoice number', () => {
    expect(byId('input-tax').pdf.buildPayload(einvoiceRow)).toEqual({
      EInvoiceRecordIdentifier: 'rec-1',
      EInvoiceAggregateIdentifier: 'agg-1',
      DocumentAggregateIdentifier: 'doc-1',
      TaxpayerAggregateIdentifier: 'buyer-1',
      LetterNumber: '04002500000001',
      DocumentDate: '2025-08-01T00:00:00',
      EInvoiceMenuType: 'Input',
      TaxInvoiceStatus: 'APPROVED',
    });
  });

  it('output return uses the seller as taxpayer and the return number', () => {
    const payload = byId('output-return').pdf.buildPayload(einvoiceRow);
    expect(payload).toMatchObject({
      TaxpayerAggregateIdentifier: 'seller-1',
      LetterNumber: 'RET-01',
      EInvoiceMenuType: 'OutgoingReturn',
    });
  });

  it('e-Bupot payload carries the upper-case type', () => {
    const payload = byId('ebupot-bp26').pdf.buildPayload({
      RecordId: 'r',
      WithholdingslipsAggregateIdentifier: 'w',
      TaxpayerAggregateIdentifier: 't',
      TaxIdentificationNumber: 'tin',
      DocumentFormAggregateIdentifier: 'd',
      LastUpdatedDate: 'date',
    });
    expect(payload).toEqual({
      DocumentAggregateIdentifier: 'd',
      DocumentDate: 'date',
      EbupotType: 'EBUPOTBP26',
      TaxIdentificationNumber: 'tin',
      TaxpayerAggregateIdentifier: 't',
      WithholdingSlipsAggregateIdentifier: 'w',
      WithholdingSlipsRecordIdentifier: 'r',
    });
  });

  it('uses the DJP header code per portal', () => {
    expect(byId('input-tax').pdf.dgtCode).toBe('yAQAAA==');
    expect(byId('ebupot-bpu').pdf.dgtCode).toBe('QAsAAA==');
  });
});

describe('PDF filenames (kept identical to the old extension)', () => {
  it('e-Faktur', () => {
    expect(
      byId('input-tax').pdf.filename({
        RecordId: 'rec-1',
        SellerTIN: '0123.456',
        TaxInvoiceNumber: '040.025/00001',
        BuyerTIN: '987',
      }),
    ).toBe('InputTaxInvoice_rec-1_0123456_04002500001_987.pdf');
  });

  it('input return keeps the RECEIPT prefix', () => {
    expect(byId('input-return').pdf.filename({ RecordId: 'r', ReturnNumber: 'x' })).toBe('RECEIPT_r__x_.pdf');
  });

  it('BP26 gets its own prefix (was empty: duplicated `case "ebupotbp21"` bug)', () => {
    expect(byId('ebupot-bp26').pdf.filename({ WithholdingSlipsNumber: '2600001' })).toBe(
      'M_01-DOC003_Ebupot_2126_BP26_2600001.pdf',
    );
    expect(byId('ebupot-bp21').pdf.filename({ WithholdingSlipsNumber: '2100001' })).toBe(
      'M_01-DOC002_Ebupot_2126_BP21_2100001.pdf',
    );
  });
});

describe('isListUrlFor', () => {
  it('accepts the page list hint', () => {
    expect(isListUrlFor(byId('ebupot-bpu'), `${BASE}/withholdingslipsportal/api/getebupotbpuissued`)).toBe(true);
  });

  it('accepts any /list under the same portal (old raw-data behaviour)', () => {
    expect(isListUrlFor(byId('input-tax'), `${BASE}/einvoiceportal/api/inputinvoice/list`)).toBe(true);
    expect(isListUrlFor(byId('ebupot-bpu'), `${BASE}/withholdingslipsportal/api/ebupotbpu/list`)).toBe(true);
  });

  it('rejects other portals and non-list calls', () => {
    expect(isListUrlFor(byId('input-tax'), `${BASE}/withholdingslipsportal/api/x/list`)).toBe(false);
    expect(isListUrlFor(byId('input-tax'), `${BASE}/einvoiceportal/api/lookup/currency`)).toBe(false);
  });
});

describe('rowKey', () => {
  it('trims and rejects empty keys', () => {
    expect(rowKey(byId('input-tax'), { TaxInvoiceNumber: ' 0400 ' })).toBe('0400');
    expect(rowKey(byId('input-tax'), { TaxInvoiceNumber: '  ' })).toBeNull();
    expect(rowKey(byId('input-return'), { TaxInvoiceNumber: 'x' })).toBeNull();
  });
});

describe('registry consistency', () => {
  it('has unique ids and routes', () => {
    expect(new Set(PAGES.map((p) => p.id)).size).toBe(PAGES.length);
    expect(new Set(PAGES.map((p) => p.route)).size).toBe(PAGES.length);
  });

  it('only e-Faktur pages have a detail endpoint', () => {
    for (const page of PAGES) expect(!!page.detail).toBe(page.portal === 'einvoice');
  });
});
