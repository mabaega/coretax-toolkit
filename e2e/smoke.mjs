/**
 * End-to-end smoke test: real Chromium + the built extension + fake portal.
 *
 *   npm run build && npm run e2e
 *
 * Set CHROMIUM_PATH to use a specific Chromium build (branded Google Chrome
 * no longer accepts --load-extension; use Chromium / Chrome for Testing).
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import { chromium } from 'playwright';
import { BROKEN_INVOICE, installMockPortal, ORIGIN } from './mock-portal.mjs';

const extensionPath = resolve('.output/chrome-mv3');
const workDir = mkdtempSync(join(tmpdir(), 'coretax-e2e-'));
const screenshots = process.env.SCREENSHOT_DIR ?? workDir;

/**
 * Minimal XLSX reader for the e2e test: rows of { t: 's' | 'n' | 'date', v }.
 * Styled cells are reported by style: date (s=2), money (s=3), percent (s=4).
 */
function readSheet(file) {
  const xml = strFromU8(unzipSync(readFileSync(file))['xl/worksheets/sheet1.xml']);
  const rows = [];
  for (const row of xml.matchAll(/<row [^>]*>(.*?)<\/row>/gs)) {
    const cells = [];
    for (const c of row[1].matchAll(/<c ([^>]*?)(?:\/>|>(.*?)<\/c>)/gs)) {
      const attrs = c[1];
      const body = c[2] ?? '';
      if (/t="inlineStr"/.test(attrs)) {
        const text = body.match(/<t[^>]*>(.*?)<\/t>/s)?.[1] ?? '';
        cells.push({ t: 's', v: text.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&') });
      } else {
        const v = Number(body.match(/<v>(.*?)<\/v>/s)?.[1]);
        const style = attrs.match(/ s="(\d)"/)?.[1];
        cells.push({ t: { 2: 'date', 3: 'money', 4: 'percent' }[style] ?? 'n', v });
      }
    }
    rows.push(cells);
  }
  return rows;
}

const context = await chromium.launchPersistentContext(join(workDir, 'profile'), {
  headless: process.env.HEADED ? false : true,
  executablePath: process.env.CHROMIUM_PATH || undefined,
  acceptDownloads: true,
  viewport: { width: 1280, height: 800 },
  args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
});

const log = await installMockPortal(context);
const page = context.pages()[0] ?? (await context.newPage());
const downloads = [];
page.on('download', (d) => downloads.push(d));
page.on('pageerror', (e) => console.error('[page error]', e.message));

async function nextDownloads(count, timeout = 30_000) {
  const start = Date.now();
  while (downloads.length < count) {
    if (Date.now() - start > timeout) throw new Error(`expected ${count} downloads, got ${downloads.length}`);
    await page.waitForTimeout(100);
  }
  const taken = downloads.splice(0, count);
  return Promise.all(
    taken.map(async (d) => {
      const file = join(workDir, d.suggestedFilename());
      await d.saveAs(file);
      return { name: d.suggestedFilename(), file };
    }),
  );
}

const step = (name) => console.log(`\n▶ ${name}`);
const panelText = () => page.locator('.ct-panel').innerText();

try {
  step('Page loads; interceptor catches the very first (XHR) list call');
  await page.goto(`${ORIGIN}/e-invoice-portal/id-ID/input-tax`);
  await page.locator('.ct-fab[data-state="ready"]').waitFor({ timeout: 10_000 });
  console.log('  FAB is ready without any "refresh table" click');

  step('Select two rows in the table, open the panel');
  await page.locator('[data-key="0400250000001"]').click();
  await page.locator('[data-key="0400250000002"]').click();
  await page.locator('.ct-fab').click();
  await page.locator('.ct-panel').waitFor();
  await page.waitForTimeout(150);
  let text = await panelText();
  assert.match(text, /Sesi aktif/);
  assert.match(text, /3 baris di tabel/);
  assert.match(text, /2 dicentang/);
  await page.screenshot({ path: join(screenshots, 'e2e-1-panel.png') });

  step('PDF: selected rows as ZIP');
  await page.getByRole('button', { name: 'Unduh PDF' }).click();
  const [zip] = await nextDownloads(1);
  assert.match(zip.name, /^CoreTax_InputTax_PDF_.*\.zip$/);
  const entries = unzipSync(readFileSync(zip.file));
  assert.deepEqual(Object.keys(entries).sort(), [
    'InputTaxInvoice_rec-1_0012345678901234_0400250000001_0098765432109876.pdf',
    'InputTaxInvoice_rec-2_0012345678901234_0400250000002_0098765432109876.pdf',
  ]);
  assert.equal(strFromU8(Object.values(entries)[0]).startsWith('%PDF-1.4'), true);
  await page.getByText('Unduhan selesai').waitFor();
  console.log(`  ${zip.name}: ${Object.keys(entries).length} PDFs`);

  const pdfCall = log.find((l) => l.path.endsWith('/download-invoice-document'));
  assert.deepEqual(pdfCall.body, {
    EInvoiceRecordIdentifier: 'rec-1',
    EInvoiceAggregateIdentifier: 'agg-1',
    DocumentAggregateIdentifier: 'doc-1',
    TaxpayerAggregateIdentifier: 'buyer-tp',
    LetterNumber: '0400250000001',
    DocumentDate: '2025-03-08T10:00:00',
    EInvoiceMenuType: 'Input',
    TaxInvoiceStatus: 'APPROVED',
  });

  step('PDF: all table rows as separate files, one document fails');
  await page.getByRole('button', { name: 'Selesai' }).click();
  await page.getByText('Semua baris di halaman tabel').click();
  await page.getByText('Gabungkan dalam satu file ZIP').click();
  await page.getByRole('button', { name: 'Unduh PDF' }).click();
  await page.getByText('Selesai sebagian').waitFor({ timeout: 30_000 });
  const loose = await nextDownloads(2);
  assert.equal(loose.every((f) => f.name.endsWith('.pdf')), true);
  text = await panelText();
  assert.match(text, /Berhasil: 2 dari 3/);
  assert.match(text, new RegExp(BROKEN_INVOICE));
  await page.screenshot({ path: join(screenshots, 'e2e-2-partial.png') });
  console.log(`  saved ${loose.length}, failure for ${BROKEN_INVOICE} reported`);

  step('Raw data: Excel list + details for a period');
  await page.getByRole('button', { name: 'Selesai' }).click();
  await page.getByRole('tab', { name: 'Data Mentah' }).click();
  await page.locator('.ct-body select').nth(0).selectOption('3');
  await page.locator('.ct-body select').nth(1).selectOption('4');
  await page.locator('.ct-body input[type="number"]').fill('2025');
  await page.locator('.ct-body select').nth(2).selectOption('xlsx');
  await page.getByText('Sertakan detail per faktur').click();
  await page.getByRole('button', { name: 'Unduh Data' }).click();
  await page.getByText('Data berhasil diunduh').waitFor({ timeout: 30_000 });
  const [listXlsx, detailXlsx] = await nextDownloads(2);

  const periodCall = log.filter((l) => l.path.endsWith('/inputinvoice/list')).at(-1);
  assert.equal(periodCall.body.Rows, 0);
  assert.equal(periodCall.body.TaxpayerAggregateIdentifier, 'tp-1');
  assert.deepEqual(periodCall.body.Filters.map((f) => [f.PropertyName, f.Value]), [
    ['TaxInvoiceYear', 2025],
    ['TaxInvoicePeriod', ['TD.00703', 'TD.00704']],
  ]);

  assert.match(listXlsx.name, /^coretax_InputTax_2025_3_4_.*\.xlsx$/);
  assert.match(detailXlsx.name, /^coretax_InputTax-details_2025_3_4_.*\.xlsx$/);
  // Default = "Ringkas": Indonesian labels, only the columns most people need.
  const list = readSheet(listXlsx.file);
  assert.equal(list.length, 5, 'header + 4 period rows');
  assert.deepEqual(
    list[0].map((c) => c.v),
    ['Nomor Faktur', 'Tanggal Faktur', 'Masa Pajak', 'Tahun Pajak', 'NPWP Penjual', 'Nama Penjual', 'Referensi', 'Harga Jual', 'DPP Nilai Lain', 'PPN', 'PPnBM', 'Status'],
  );
  const col = (rows, name) => rows[0].findIndex((c) => c.v === name);
  const first = list[1];
  assert.deepEqual(first[col(list, 'NPWP Penjual')], { t: 's', v: '0012345678901234' }, 'TIN kept as text');
  assert.deepEqual(first[col(list, 'Nama Penjual')], { t: 's', v: 'PT Penjual "1", Tbk' }, 'quotes and markup intact');
  assert.equal(first[col(list, 'Tanggal Faktur')].t, 'date', 'date is a real Excel date');
  assert.equal(first[col(list, 'Tanggal Faktur')].v, 45723, '2025-03-07 as an Excel serial');
  assert.deepEqual(first[col(list, 'Masa Pajak')], { t: 'n', v: 3 }, 'period code TD.00703 -> month 3');
  assert.deepEqual(first[col(list, 'Tahun Pajak')], { t: 'n', v: 2025 }, 'year string -> number');
  assert.deepEqual(first[col(list, 'PPN')], { t: 'money', v: 11000 }, 'amount with the money format');
  const detail = readSheet(detailXlsx.file);
  assert.equal(detail.length, 1 + 4 * 2, 'one row per transaction line');
  const detailCall = log.find((l) => l.path.endsWith('/inputinvoice/view'));
  assert.deepEqual(detailCall.body, { RecordIdentifier: 'rec-1', TaxpayerAggregateIdentifier: 'tp-1', EinvoiceVATStatus: 'VAT_VAT' });
  await page.screenshot({ path: join(screenshots, 'e2e-3-raw.png') });
  console.log(`  ${listXlsx.name} (${list.length - 1} rows), ${detailXlsx.name} (${detail.length - 1} rows)`);

  step('Raw data: "Lengkap" exports every field under the portal\'s own names');
  await page.getByRole('button', { name: 'Selesai' }).click();
  await page.getByRole('tab', { name: 'Data Mentah' }).click();
  await page.locator('.ct-body select').nth(3).selectOption('full');
  await page.getByText('Sertakan detail per faktur').click(); // off again: list only
  await page.getByRole('button', { name: 'Unduh Data' }).click();
  await page.getByText('Data berhasil diunduh').waitFor({ timeout: 30_000 });
  const [fullXlsx] = await nextDownloads(1);
  const full = readSheet(fullXlsx.file);
  const fullHeaders = full[0].map((c) => c.v);
  assert.ok(fullHeaders.includes('SellerTIN') && fullHeaders.includes('TaxInvoiceNumber'), 'portal field names');
  assert.ok(!fullHeaders.includes('Nomor Faktur'), 'no Indonesian labels in the full export');
  assert.equal(full.length, 5);
  console.log(`  ${fullXlsx.name}: ${fullHeaders.length} columns`);

  step('SPA navigation: the new page gets its own rows (fetch transport)');
  await page.getByRole('button', { name: 'Selesai' }).click();
  await page.locator('#nav-output').click();
  await page.locator('.ct-subtitle', { hasText: 'Pajak Keluaran' }).waitFor({ timeout: 10_000 });
  await page.waitForFunction(() => document.querySelectorAll('#rows tr').length === 2);
  await page.waitForTimeout(200);
  text = await panelText();
  assert.match(text, /2 baris di tabel/);
  console.log('  output-tax panel shows 2 rows (not the 3 from input-tax)');

  step('No interference with the page: XMLHttpRequest identity preserved');
  const identity = await page.evaluate(() => new XMLHttpRequest() instanceof XMLHttpRequest && XMLHttpRequest.DONE === 4);
  assert.equal(identity, true);

  console.log(`\n✔ E2E smoke test passed. Artifacts: ${workDir}`);
} catch (e) {
  await page.screenshot({ path: join(screenshots, 'e2e-failure.png') }).catch(() => {});
  console.error(`\n✖ E2E failed (screenshot in ${screenshots}):`, e);
  process.exitCode = 1;
} finally {
  await context.close();
}
