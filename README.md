# CoreTax Toolkit

Browser extension for the Indonesian tax portal **CoreTax DJP**
(`coretaxdjp.pajak.go.id`). It merges and replaces four legacy extensions,
which are kept in the separate
[`mabaega/CoreTax-Next`](https://github.com/mabaega/CoreTax-Next) repository
until this one has been verified on the live portal:

| Legacy extension | Replaced by |
|---|---|
| `ChromeCoreTaxEnhancedPDFDownloader` (v1.0.1) | "Unduh PDF" tab |
| `MozzilaCoreTaxEnhancedPDFDownloader` (v3.0.3) | "Unduh PDF" tab |
| `ChromeCoreTaxRawDataDownloader` (v1.1.0) | "Data Mentah" tab |
| `MozillaCoreTaxRawDataDownloader` (v1.1.0) | "Data Mentah" tab |

One TypeScript codebase builds both the Chrome and the Firefox package.

## Features

**PDF download** (e-Faktur and e-Bupot)
- Source: rows ticked in the table, every row on the current table page, or
  every document in a tax period (fetched from the server, not limited to the
  visible page).
- Save as one ZIP (default) or as separate files.
- Per-document failure report; cancel at any time. When you cancel or the
  session expires midway, the files already fetched are still saved.

**Raw data export**
- List of all records for a year and month range, as Excel (.xlsx, the default) or JSON.
  XLSX stores numbers as real numbers, dates as real dates and identifiers as
  text, so values do not depend on the Windows regional settings (a CSV opened
  in Excel with an Indonesian locale can misread `1500.5`, which is why there
  is no CSV export). JSON is meant for developers.
- Excel has two column sets. **Ringkas** (default) keeps the columns most people
  need, with Indonesian labels, real dates, amounts with thousands separators
  and tax rates as percentages. **Lengkap** exports every field under the
  portal's own names. Ringkas columns are declared per page in `pages.ts`
  (`columns`) and exist only for e-Faktur Pajak Masukan, the one page whose
  field names have been checked against a real export; other pages export all
  columns until their field names are confirmed.
- Dates are read as written (`2025-01-14T00:00:00+07:00` is 14 January) and do
  not shift with the computer's time zone.
- Optional full detail document per e-Faktur (a second file, one row per
  transaction line).
- Year and months come from the panel, not from the table's own period filter,
  so a table showing only two months still exports the whole year.
- Every other filter active in the table (verified on the live Pajak Masukan
  page with an NPWP filter) restricts the export. Clear them first to export
  everything in the period.

**Supported pages:** Pajak Masukan, Retur Pajak Masukan, Pajak Keluaran, Retur
Pajak Keluaran, e-Bupot BPU, BPNR, BP21, BP26, SP and CY.

**Verification status:** the period filter (`TaxInvoiceYear` / `TaxInvoicePeriod`)
is verified for e-Faktur only. For e-Bupot the real field names are unconfirmed;
if the table filters its period through a different field, the period export
stops with an error instead of returning a partial result.

## Development

```bash
npm install            # also runs `wxt prepare`
npm run dev            # Chrome with hot reload
npm run dev:firefox    # Firefox with hot reload
npm run check          # typecheck + unit tests
npm run e2e            # build + end-to-end test against a fake portal
npm run zip            # store package for Chrome  -> .output/*.zip
npm run zip:firefox    # store package (+ sources) for Firefox
```

`npm run e2e` needs a Chromium that accepts `--load-extension` (branded Google
Chrome no longer does). Point `CHROMIUM_PATH` at a Playwright/Chrome-for-Testing
build, e.g. `CHROMIUM_PATH=".../ms-playwright/chromium-1234/chrome-win64/chrome.exe"`.
Set `HEADED=1` to watch it run.

### Reproducing the store build

Requirements: Node.js 22.12 or later (developed and tested with Node 24) and
npm 10 or later, on Windows, macOS or Linux. No other tools are needed.

```bash
npm ci                 # installs the exact versions from package-lock.json
npm run zip:firefox    # -> .output/coretax-toolkit-<version>-firefox.zip
npm run zip            # -> .output/coretax-toolkit-<version>-chrome.zip
```

The unpacked build is also left in `.output/firefox-mv3` and
`.output/chrome-mv3`. The bundler (WXT with Vite) only concatenates and
minifies the TypeScript in `src/`; nothing else is generated.

## Architecture

```
 portal page (MAIN world)                 extension (isolated world)
┌──────────────────────────┐ postMessage ┌──────────────────────────────────────┐
│ bridge/interceptor.ts    │────────────▶│ entrypoints/toolkit.content          │
│  observes fetch + XHR:   │  token,     │  SessionStore  (token, list per URL) │
│  bearer token, list      │  list       │  CoreTaxApi    (retry, timeout,      │
│  responses (Payload.Data)│◀────────────│                 cancel, 401 handling)│
└──────────────────────────┘  replay     │  features/     (pdf-download,        │
                                         │                 raw-export)          │
                                         │  ui/app.ts     (Shadow DOM panel)    │
                                         └──────────────────────────────────────┘
```

| Path | Responsibility |
|---|---|
| `src/core/pages.ts` | **Registry of supported pages.** Routes, endpoints, PDF payloads, file names and key columns are data. Start here when DJP changes something. |
| `src/core/endpoints.ts` | Portal origin and API prefixes (the only `core` code bundled into the page). |
| `src/bridge/` | Interceptor plus a message protocol whose parser checks message shape. |
| `src/core/session.ts` | Captured token and list responses, looked up per page. |
| `src/core/api.ts`, `queue.ts` | HTTP client and sequential job runner. |
| `src/core/selection.ts` | Reads ticked rows from the PrimeNG table DOM. |
| `src/core/table.ts`, `xlsx.ts`, `period.ts`, `filename.ts`, `save.ts` | Pure helpers (unit tested). |
| `src/features/` | PDF and raw-export flows, independent of the UI. |
| `src/ui/` | Floating button + panel, rendered in a shadow root. |
| `e2e/` | Playwright smoke test with a fake CoreTax portal. |

### Design decisions

- **The interceptor runs at `document_start` in the MAIN world.** The
  extension therefore sees the portal's very first list request. The legacy
  extensions were injected after load, so users had to refresh the table
  before the button worked.
- **The interceptor only observes.** It never modifies requests or responses.
  XHR is patched on the prototype, so `instanceof XMLHttpRequest` keeps working
  for the portal.
- **Captured data is scoped per page.** List responses are keyed by URL and
  matched to the current page. Records from the previous page are never
  offered after SPA navigation.
- **Requests are sequential and paced** (1 s per PDF, 300 ms per detail
  request), the same pacing the legacy extensions used without being blocked.
- **Minimal permissions:** `storage` (remembers UI preferences only) plus host
  access to `coretaxdjp.pajak.go.id`. Content scripts are declared in the
  manifest, so `tabs`, `scripting`, `activeTab` and `webNavigation` are no
  longer needed.
- **No `innerHTML`:** all portal-derived text is inserted as text nodes.

## Behaviour changes vs. the legacy extensions

Intentional fixes:
- BP26 PDFs are named `M_01-DOC003_Ebupot_2126_BP26_<number>.pdf`. Previously
  the prefix was empty because of a duplicated `case "ebupotbp21"`.
- The CSV export of the legacy raw-data extension was replaced by XLSX (see
  above): a CSV cannot carry types, so Excel misreads decimals, dates and long
  identifiers depending on the regional settings.
- The tax-year upper bound follows the calendar (current year + 1) instead of
  a hard-coded 2030.
- Raw export saves partial detail results instead of discarding them on cancel.

PDF file names and raw-export file names (now ending in `.xlsx` or `.json`) are
otherwise unchanged. Column names in the raw export are the portal's own.

## Release notes for the stores

- **Separate listings.** Both stores get a new item; the legacy listings are
  left untouched until this extension has been verified on all document types.
- **Firefox:** gecko ID `coretax-toolkit@mabaega.github.io` (permanent once
  published). The minimum version is Firefox 140 (MV3 `world: "MAIN"` plus
  `data_collection_permissions`). The build passed `web-ext lint` with no
  errors or warnings when it was first set up.
- **Chrome:** upload `.output/coretax-toolkit-<version>-chrome.zip` as a new
  item; the Web Store assigns its own extension ID.
- Users who keep a legacy extension installed alongside this one see two
  floating buttons. Both keep working, because the hooks only observe.

## Known risks

- **Undocumented API.** All endpoints, payload fields and the `x-dgt-code`
  values were reverse-engineered from the portal. A DJP change can break
  downloads without notice. The page registry keeps the fix in one place.
- **DOM-dependent selection.** "Ticked rows" relies on PrimeNG markup.
  Several selectors are tried, and the key column is only a hint, but a large
  portal redesign would still need an update in `selection.ts`.
- **Token exposure on the page.** The bearer token crosses from the MAIN world
  to the extension via `window.postMessage`, so other scripts on the CoreTax
  page could observe it. Those scripts can already read it from the portal's
  own requests, so this adds no new exposure, but keep it in mind if the
  protocol is extended.

## Disclaimer

CoreTax Toolkit is an unofficial tool and is not affiliated with, endorsed by
or sponsored by the Directorate General of Taxes (DJP). Check exported data
against the portal before relying on it for tax reporting.

See [docs/privacy-policy.md](docs/privacy-policy.md) for what the extension
reads and stores.

## License

[MIT](LICENSE)
