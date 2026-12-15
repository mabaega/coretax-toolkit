/**
 * A fake CoreTax portal served through Playwright request routing, so the
 * real built extension can be exercised end to end without a DJP account.
 *
 * It imitates what the extension depends on:
 *   - Angular-style XHR (responseType "text") and fetch list calls with a
 *     bearer token and a PrimeNG lazy-table request body
 *   - a PrimeNG-like table with checkbox cells
 *   - SPA navigation via history.pushState
 *   - the list, PDF download and detail ("view") endpoints
 */

export const TOKEN = 'tok-123';
export const ORIGIN = 'https://coretaxdjp.pajak.go.id';

const invoice = (n, extra = {}) => ({
  RecordId: `rec-${n}`,
  AggregateIdentifier: `agg-${n}`,
  DocumentFormAggregateIdentifier: `doc-${n}`,
  BuyerTaxpayerAggregateIdentifier: 'buyer-tp',
  SellerTaxpayerAggregateIdentifier: 'seller-tp',
  TaxInvoiceNumber: `040025000000${n}`,
  SellerTIN: '0012345678901234',
  BuyerTIN: '0098765432109876',
  SellerName: `PT Penjual "${n}", Tbk`,
  SellerTaxpayerName: `PT Penjual "${n}", Tbk`,
  SellingPrice: 100000 * n,
  TaxInvoicePeriod: 'TD.00703',
  TaxInvoiceYear: '2025',
  TaxInvoiceStatus: 'APPROVED',
  TaxInvoiceDate: '2025-03-07T00:00:00',
  LastUpdatedDate: '2025-03-08T10:00:00',
  VAT: 11000 * n,
  ...extra,
});

/** Rows of the first table page, per list endpoint. */
const TABLE = {
  inputinvoice: [invoice(1), invoice(2), invoice(3)],
  outgoinginvoice: [invoice(7), invoice(8)],
};
/** Everything for the period (returned when Rows === 0). */
const PERIOD = [invoice(1), invoice(2), invoice(3), invoice(4)];

/** Document number whose PDF download always fails, to test failure reporting. */
export const BROKEN_INVOICE = invoice(3).TaxInvoiceNumber;

function pageHtml(listEndpoint, transport) {
  return `<!doctype html><html><head><title>CoreTax mock</title>
<style>td,th{border:1px solid #ccc;padding:4px} .p-checkbox-box{width:14px;height:14px;border:1px solid #333;cursor:pointer}
.p-checkbox-box.p-highlight{background:#2563eb}</style></head>
<body>
<h1 id="title">CoreTax mock</h1>
<button id="nav-output" onclick="history.pushState({}, '', '/e-invoice-portal/id-ID/output-tax'); load('/einvoiceportal/api/outgoinginvoice/list', 'fetch')">Pajak Keluaran</button>
<table><thead><tr><th><div class="p-checkbox-box"></div></th><th>A</th><th>B</th><th>C</th><th>Nomor Faktur</th></tr></thead>
<tbody id="rows"></tbody></table>
<script>
const TOKEN = ${JSON.stringify(TOKEN)};
function render(rows) {
  const tbody = document.getElementById('rows');
  tbody.textContent = '';
  for (const r of rows) {
    const tr = document.createElement('tr');
    const box = document.createElement('div');
    box.className = 'p-checkbox-box';
    box.dataset.key = r.TaxInvoiceNumber;
    box.onclick = () => box.classList.toggle('p-highlight');
    const td0 = document.createElement('td'); td0.append(box); tr.append(td0);
    for (const v of ['x', 'y', 'z']) { const td = document.createElement('td'); td.textContent = v; tr.append(td); }
    const key = document.createElement('td');
    key.append(r.TaxInvoiceNumber + ' ');
    const badge = document.createElement('span'); badge.textContent = 'APPROVED'; key.append(badge);
    tr.append(key);
    tbody.append(tr);
  }
}
const body = JSON.stringify({ First: 0, Rows: 10, TaxpayerAggregateIdentifier: 'tp-1',
  Filters: [{ PropertyName: 'TaxInvoiceYear', Value: 2024, MatchMode: 'equals' }] });
function load(url, transport) {
  if (transport === 'fetch') {
    fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + TOKEN }, body })
      .then(r => r.json()).then(j => render(j.Payload.Data));
    return;
  }
  const xhr = new XMLHttpRequest();
  xhr.open('POST', url);
  xhr.responseType = 'text';
  xhr.setRequestHeader('Content-Type', 'application/json');
  xhr.setRequestHeader('Authorization', 'Bearer ' + TOKEN);
  xhr.onload = () => render(JSON.parse(xhr.responseText).Payload.Data);
  xhr.send(body);
}
// The portal loads its list immediately, before the user does anything.
load(${JSON.stringify(listEndpoint)}, ${JSON.stringify(transport)});
</script></body></html>`;
}

/** Install the fake portal on a Playwright BrowserContext. Returns a request log. */
export async function installMockPortal(context) {
  const log = [];
  await context.route(`${ORIGIN}/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.toLowerCase();

    if (req.method() === 'GET') {
      if (path.endsWith('/input-tax')) return route.fulfill({ contentType: 'text/html', body: pageHtml('/einvoiceportal/api/inputinvoice/list', 'xhr') });
      if (path.endsWith('/output-tax')) return route.fulfill({ contentType: 'text/html', body: pageHtml('/einvoiceportal/api/outgoinginvoice/list', 'fetch') });
      return route.fulfill({ status: 404, body: 'not found' });
    }

    const headers = req.headers();
    const body = req.postDataJSON();
    log.push({ path, headers, body });
    const json = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });

    if (headers.authorization !== `Bearer ${TOKEN}`) return json({ Message: 'unauthorized' }, 401);

    const list = path.match(/\/einvoiceportal\/api\/(inputinvoice|outgoinginvoice)\/list$/);
    if (list) return json({ Payload: { Data: body.Rows === 0 ? PERIOD : TABLE[list[1]] } });

    if (path.endsWith('/downloadinvoice/download-invoice-document')) {
      if (headers['x-dgt-code'] !== 'yAQAAA==' || headers['x-security-request'] !== 'required') return json({ Message: 'bad headers' }, 400);
      if (body.LetterNumber === BROKEN_INVOICE) return json({ Message: 'document unavailable' }, 422);
      return json({ Content: Buffer.from(`%PDF-1.4 ${body.LetterNumber}`).toString('base64') });
    }

    if (path.endsWith('/inputinvoice/view')) {
      const form = {
        Seller: { Name: 'PT A' },
        TransactionDetailsData: {
          Rows: [
            { Name: 'Barang 1', Price: 1000 },
            { Name: 'Barang 2', Price: 2000 },
          ],
          FooterRow: { DownpaymentHistories: [] },
        },
      };
      return json({ Payload: { RecordId: body.RecordIdentifier, FormData: JSON.stringify(form) } });
    }

    return json({ Message: 'unknown endpoint' }, 404);
  });
  return log;
}
