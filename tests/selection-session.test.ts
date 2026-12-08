import { beforeEach, describe, expect, it } from 'vitest';
import { PAGES } from '@/core/pages';
import { getSelectedTableRows, matchSelectedRows } from '@/core/selection';
import { SessionStore } from '@/core/session';

const inputTax = PAGES.find((p) => p.id === 'input-tax')!;
const outputTax = PAGES.find((p) => p.id === 'output-tax')!;
const BASE = 'https://coretaxdjp.pajak.go.id';

function row(cells: string[], opts: { checkbox?: string; trAttrs?: Record<string, string> } = {}): string {
  const attrs = Object.entries(opts.trAttrs ?? {}).map(([k, v]) => ` ${k}="${v}"`).join('');
  const box = opts.checkbox ?? '<div class="p-checkbox-box"></div>';
  return `<tr${attrs}><td>${box}</td>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`;
}

describe('selection', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  const records = [{ TaxInvoiceNumber: '0400' }, { TaxInvoiceNumber: '0401' }, { TaxInvoiceNumber: '0402' }];

  it('finds rows checked via PrimeNG highlight, aria and native checkboxes', () => {
    document.body.innerHTML = `<table>
      <thead><tr><th><div class="p-checkbox-box p-highlight"></div></th></tr></thead>
      <tbody>
        ${row(['a', 'b', 'c', '0400'], { checkbox: '<div class="p-checkbox-box p-highlight"></div>' })}
        ${row(['a', 'b', 'c', '0401'])}
        ${row(['a', 'b', 'c', '0402'], { trAttrs: { 'aria-selected': 'true' } })}
      </tbody></table>`;
    const selected = getSelectedTableRows();
    expect(selected).toHaveLength(2);
    expect(matchSelectedRows(inputTax, records, selected).map((r) => r.TaxInvoiceNumber)).toEqual(['0400', '0402']);
  });

  it('uses the configured column first, ignoring nested badge text', () => {
    // keyColumnIndex 4 -> fifth <td> (the first <td> is the checkbox).
    document.body.innerHTML = `<table><tbody>
      ${row(['x', 'y', 'z', '0401 <span class="badge">BARU</span>'], { checkbox: '<input type="checkbox" checked>' })}
    </tbody></table>`;
    expect(matchSelectedRows(inputTax, records, getSelectedTableRows())).toEqual([{ TaxInvoiceNumber: '0401' }]);
  });

  it('falls back to scanning every cell when columns move', () => {
    document.body.innerHTML = `<table><tbody>
      ${row(['0402', 'other', 'other', 'other', 'other', 'other'], { trAttrs: { class: 'p-highlight' } })}
    </tbody></table>`;
    expect(matchSelectedRows(inputTax, records, getSelectedTableRows())).toEqual([{ TaxInvoiceNumber: '0402' }]);
  });

  it('ignores unknown keys and duplicates', () => {
    document.body.innerHTML = `<table><tbody>
      ${row(['9999'], { trAttrs: { 'aria-selected': 'true' } })}
      ${row(['0400'], { trAttrs: { 'aria-selected': 'true' } })}
      ${row(['0400'], { trAttrs: { 'aria-selected': 'true' } })}
    </tbody></table>`;
    expect(matchSelectedRows(inputTax, records, getSelectedTableRows())).toEqual([{ TaxInvoiceNumber: '0400' }]);
  });
});

describe('SessionStore', () => {
  it('normalises tokens and notifies only on change', () => {
    const s = new SessionStore();
    let calls = 0;
    s.subscribe(() => calls++);
    s.setToken('Bearer abc');
    s.setToken('abc');
    expect(s.getToken()).toBe('abc');
    expect(calls).toBe(1);
    s.clearToken();
    expect(s.getToken()).toBeNull();
  });

  it('keeps list captures separate per page (no stale rows after navigation)', () => {
    const s = new SessionStore();
    s.recordList({ url: `${BASE}/einvoiceportal/api/outgoinginvoice/list`, requestBody: null, rows: [{ TaxInvoiceNumber: 'out' }] });
    // Captured later, and also ends in "/list": must still not leak into output-tax.
    s.recordList({ url: `${BASE}/einvoiceportal/api/inputinvoice/list`, requestBody: null, rows: [{ TaxInvoiceNumber: 'in' }] });
    expect(s.listFor(outputTax)?.rows).toEqual([{ TaxInvoiceNumber: 'out' }]);
    expect(s.listFor(inputTax)?.rows).toEqual([{ TaxInvoiceNumber: 'in' }]);
  });

  it('has no rows for a page whose list has not loaded yet', () => {
    const s = new SessionStore();
    s.recordList({ url: `${BASE}/einvoiceportal/api/inputinvoice/list`, requestBody: null, rows: [{ TaxInvoiceNumber: 'in' }] });
    expect(s.listFor(outputTax)).toBeNull();
  });

  it('returns the most recent capture for a page', () => {
    const s = new SessionStore();
    const url = `${BASE}/einvoiceportal/api/inputinvoice/list`;
    s.recordList({ url, requestBody: null, rows: [{ TaxInvoiceNumber: '1' }] });
    s.recordList({ url, requestBody: null, rows: [{ TaxInvoiceNumber: '2' }] });
    expect(s.listFor(inputTax)?.rows).toEqual([{ TaxInvoiceNumber: '2' }]);
  });
});
