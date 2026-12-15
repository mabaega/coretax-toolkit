import { AuthError, isAbortError, type CoreTaxApi } from '@/core/api';
import type { PageDef } from '@/core/pages';
import { MIN_TAX_YEAR, MONTH_NAMES, describePeriod, maxTaxYear, validatePeriod } from '@/core/period';
import type { QueueFailure } from '@/core/queue';
import { getSelectedTableRows, matchSelectedRows } from '@/core/selection';
import type { SessionStore } from '@/core/session';
import { REQUEST_DELAY_MS, type PdfSource, type Settings } from '@/core/settings';
import type { CoreTaxRow, PeriodFilter } from '@/core/types';
import { downloadPdfs } from '@/features/pdf-download';
import { exportRaw, fetchPeriodRows } from '@/features/raw-export';
import { h, icon, ICONS } from './dom';

export interface AppDeps {
  session: SessionStore;
  api: CoreTaxApi;
  settings: Settings;
  onSettingsChange: (s: Settings) => void;
  qrisUrl: string;
  version: string;
}

type View = 'form' | 'busy' | 'result' | 'donate';
type Tone = 'success' | 'warning' | 'error';

interface ResultModel {
  tone: Tone;
  title: string;
  lines: string[];
  failures: { label: string; message: string }[];
}

const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));

function seconds(ms: number): string {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} detik` : `${Math.floor(s / 60)} menit ${s % 60} detik`;
}

/**
 * The whole in-page UI: one floating button and one panel with two tools
 * (PDF and raw data). Replaces the two separate floating buttons of the old
 * extensions, which stacked on top of each other when both were installed.
 *
 * Rendering is deliberately simple: views are rebuilt on discrete changes
 * (tab switch, start/finish of a job), while frequently changing numbers
 * (session status, selection count, progress) are patched in place so form
 * inputs never lose focus or values while the user types.
 */
export class ToolkitApp {
  private page: PageDef | null = null;
  /** Navigation that happened while a job or its result was on screen. */
  private pendingPage: PageDef | null | undefined;
  private open = false;
  private view: View = 'form';
  private result: ResultModel | null = null;
  private abort: AbortController | null = null;
  private period: PeriodFilter = { year: new Date().getFullYear(), monthFrom: 1, monthTo: 12 };
  private selectedCount = 0;

  private readonly root = h('div', { class: 'ct-root' });
  private readonly fab: HTMLButtonElement;
  private panel: HTMLElement | null = null;
  private refs: Partial<Record<string, HTMLElement>> = {};

  constructor(private readonly deps: AppDeps) {
    this.fab = h(
      'button',
      {
        class: 'ct-fab',
        type: 'button',
        'aria-label': 'Buka CoreTax Toolkit',
        onclick: () => this.toggle(),
      },
      icon([...ICONS.download], 22),
      h('span', { class: 'ct-fab-dot' }),
    );
    deps.session.subscribe(() => this.refreshStatus());
  }

  mount(container: HTMLElement): void {
    container.append(this.root);
    // Selection changes in the portal table are plain DOM clicks; re-count after them.
    const recount = () => this.open && setTimeout(() => this.refreshStatus(), 60);
    document.addEventListener('click', recount, true);
    document.addEventListener('keyup', recount, true);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.open && this.view !== 'busy') this.hide();
    });
  }

  /** Called on every SPA navigation. */
  setPage(page: PageDef | null): void {
    // A running job keeps its own page reference and the panel stays up;
    // the navigation is applied once the user leaves the result view.
    if (this.view === 'busy' || this.view === 'result') {
      this.pendingPage = page;
      return;
    }
    const changed = page?.id !== this.page?.id;
    this.page = page;
    if (!page) {
      this.hide();
      this.fab.remove();
      return;
    }
    if (!this.fab.isConnected) this.root.append(this.fab);
    if (changed && this.open) this.render();
    this.refreshStatus();
  }

  toggle(): void {
    if (this.open) this.hide();
    else this.show();
  }

  show(): void {
    if (!this.page) return;
    this.open = true;
    if (this.view === 'donate' || this.view === 'result') this.view = 'form';
    this.render();
  }

  hide(): void {
    if (this.view === 'busy') return; // keep progress visible until the job ends
    this.open = false;
    this.panel?.remove();
    this.panel = null;
    if (this.view === 'result') this.view = 'form';
    this.applyPendingPage();
  }

  private applyPendingPage(): void {
    if (this.pendingPage === undefined) return;
    const page = this.pendingPage;
    this.pendingPage = undefined;
    this.setPage(page);
  }

  // ----------------------------------------------------------------- render

  private render(): void {
    this.panel?.remove();
    this.refs = {};
    if (!this.open || !this.page) return;

    const page = this.page;
    const body =
      this.view === 'busy'
        ? this.renderBusy()
        : this.view === 'result'
          ? this.renderResult()
          : this.view === 'donate'
            ? this.renderDonate()
            : this.renderForm(page);

    this.panel = h(
      'section',
      { class: 'ct-panel', role: 'dialog', 'aria-label': 'CoreTax Toolkit' },
      h(
        'header',
        { class: 'ct-header' },
        h(
          'div',
          { class: 'ct-header-text' },
          h('div', { class: 'ct-title' }, 'CoreTax Toolkit'),
          h('div', { class: 'ct-subtitle' }, page.label),
        ),
        this.view !== 'busy' &&
          h('button', { class: 'ct-icon-btn', type: 'button', 'aria-label': 'Tutup', onclick: () => this.hide() }, icon([...ICONS.close], 18)),
      ),
      this.renderStatus(),
      body,
      h(
        'footer',
        { class: 'ct-footer' },
        h('span', null, `v${this.deps.version}`),
        this.view !== 'busy' &&
          h(
            'button',
            { class: 'ct-link', type: 'button', onclick: () => this.go('donate') },
            icon([...ICONS.heart], 13),
            'Dukung Pengembang',
          ),
      ),
    );
    this.root.append(this.panel);
    this.refreshStatus();
  }

  private renderStatus(): HTMLElement {
    const token = h('span', { class: 'ct-chip' });
    const table = h('span', { class: 'ct-chip' });
    const selected = h('span', { class: 'ct-chip' });
    const hint = h('div', { class: 'ct-hint' });
    this.refs.chipToken = token;
    this.refs.chipTable = table;
    this.refs.chipSelected = selected;
    this.refs.hint = hint;
    return h('div', null, h('div', { class: 'ct-status' }, token, table, selected), hint);
  }

  private renderForm(page: PageDef): HTMLElement {
    const { settings } = this.deps;
    const tab = (id: Settings['tab'], label: string) =>
      h(
        'button',
        {
          class: 'ct-tab',
          type: 'button',
          role: 'tab',
          'aria-selected': String(settings.tab === id),
          onclick: () => {
            this.updateSettings({ tab: id });
            this.render();
          },
        },
        label,
      );

    return h(
      'div',
      null,
      h('div', { class: 'ct-tabs', role: 'tablist' }, tab('pdf', 'Unduh PDF'), tab('raw', 'Data Mentah')),
      settings.tab === 'pdf' ? this.renderPdfForm() : this.renderRawForm(page),
    );
  }

  private renderPeriodFields(): HTMLElement {
    const monthSelect = (key: 'monthFrom' | 'monthTo') =>
      h(
        'select',
        {
          class: 'ct-select',
          'aria-label': key === 'monthFrom' ? 'Dari bulan' : 'Sampai bulan',
          onchange: (e: Event) => (this.period[key] = Number((e.target as HTMLSelectElement).value)),
        },
        MONTH_NAMES.map((name, i) => h('option', { value: String(i + 1), selected: this.period[key] === i + 1 }, name)),
      );

    return h(
      'div',
      { class: 'ct-field' },
      h('span', { class: 'ct-label' }, 'Tahun & masa pajak'),
      h(
        'div',
        { class: 'ct-row' },
        h('input', {
          class: 'ct-input',
          type: 'number',
          min: String(MIN_TAX_YEAR),
          max: String(maxTaxYear()),
          value: String(this.period.year),
          'aria-label': 'Tahun pajak',
          oninput: (e: Event) => (this.period.year = Number((e.target as HTMLInputElement).value)),
        }),
        monthSelect('monthFrom'),
        monthSelect('monthTo'),
      ),
    );
  }

  private renderPdfForm(): HTMLElement {
    const { settings } = this.deps;
    const periodBox = h('div', { hidden: settings.pdfSource !== 'period' }, this.renderPeriodFields());

    const option = (value: PdfSource, label: string, countRef?: string) => {
      const count = h('span', { class: 'ct-count' });
      if (countRef) this.refs[countRef] = count;
      const input = h('input', {
        type: 'radio',
        name: 'ct-pdf-source',
        value,
        checked: settings.pdfSource === value,
        onchange: () => {
          this.updateSettings({ pdfSource: value });
          periodBox.hidden = value !== 'period';
        },
      });
      if (countRef) this.refs[`${countRef}Input`] = input;
      return h('label', { class: 'ct-option' }, input, h('span', { class: 'ct-option-text' }, label), count);
    };

    return h(
      'div',
      { class: 'ct-body', role: 'tabpanel' },
      h(
        'div',
        { class: 'ct-field' },
        h('span', { class: 'ct-label' }, 'Dokumen yang diunduh'),
        h(
          'div',
          { class: 'ct-options' },
          option('selected', 'Baris yang dicentang di tabel', 'countSelected'),
          option('table', 'Semua baris di halaman tabel', 'countTable'),
          option('period', 'Semua dokumen dalam periode'),
        ),
      ),
      periodBox,
      h(
        'label',
        { class: 'ct-check' },
        h('input', {
          type: 'checkbox',
          checked: settings.pdfZip,
          onchange: (e: Event) => this.updateSettings({ pdfZip: (e.target as HTMLInputElement).checked }),
        }),
        'Gabungkan dalam satu file ZIP',
      ),
      h(
        'div',
        { class: 'ct-actions' },
        h(
          'button',
          { class: 'ct-btn ct-btn-primary ct-btn-block', type: 'button', onclick: () => void this.startPdf() },
          icon([...ICONS.download], 16),
          'Unduh PDF',
        ),
      ),
    );
  }

  private renderRawForm(page: PageDef): HTMLElement {
    const { settings } = this.deps;
    return h(
      'div',
      { class: 'ct-body', role: 'tabpanel' },
      this.renderPeriodFields(),
      h(
        'div',
        { class: 'ct-field' },
        h('span', { class: 'ct-label' }, 'Format file'),
        h(
          'select',
          {
            class: 'ct-select',
            onchange: (e: Event) => {
              const value = (e.target as HTMLSelectElement).value;
              this.updateSettings({ rawFormat: value === 'json' ? 'json' : 'xlsx' });
              this.render(); // the column choice only exists for Excel
            },
          },
          h('option', { value: 'xlsx', selected: settings.rawFormat === 'xlsx' }, 'Excel (.xlsx), disarankan'),
          h('option', { value: 'json', selected: settings.rawFormat === 'json' }, 'JSON (untuk developer)'),
        ),
      ),
      this.renderColumnChoice(page),
      page.detail
        ? h(
            'label',
            { class: 'ct-check' },
            h('input', {
              type: 'checkbox',
              checked: settings.rawDetails,
              onchange: (e: Event) => this.updateSettings({ rawDetails: (e.target as HTMLInputElement).checked }),
            }),
            'Sertakan detail per faktur (file kedua, lebih lama)',
          )
        : h('div', { class: 'ct-note' }, 'Detail per dokumen tidak tersedia untuk e-Bupot.'),
      h(
        'div',
        { class: 'ct-note' },
        'Tahun dan bulan mengikuti pilihan di atas, bukan filter periode di tabel. Filter lain di tabel (misalnya NPWP) tetap berlaku; kosongkan dulu untuk mengambil semua.',
      ),
      h(
        'div',
        { class: 'ct-actions' },
        h(
          'button',
          { class: 'ct-btn ct-btn-primary ct-btn-block', type: 'button', onclick: () => void this.startRaw() },
          icon([...ICONS.download], 16),
          'Unduh Data',
        ),
      ),
    );
  }

  /** Summary or full columns; Excel only, and only where the page's field names are known. */
  private renderColumnChoice(page: PageDef): HTMLElement {
    const { settings } = this.deps;
    if (settings.rawFormat !== 'xlsx') return h('div');
    if (!page.columns) {
      return h('div', { class: 'ct-note' }, 'Ringkasan kolom belum tersedia untuk halaman ini; semua kolom diekspor.');
    }
    return h(
      'div',
      { class: 'ct-field' },
      h('span', { class: 'ct-label' }, 'Kolom'),
      h(
        'select',
        {
          class: 'ct-select',
          onchange: (e: Event) =>
            this.updateSettings({ rawColumns: (e.target as HTMLSelectElement).value === 'full' ? 'full' : 'summary' }),
        },
        h('option', { value: 'summary', selected: settings.rawColumns === 'summary' }, 'Ringkas (yang umum dibutuhkan)'),
        h('option', { value: 'full', selected: settings.rawColumns === 'full' }, 'Lengkap (semua kolom dari portal)'),
      ),
    );
  }

  private renderBusy(): HTMLElement {
    const title = h('div', { class: 'ct-progress-title' }, 'Memproses…');
    const fill = h('div', { class: 'ct-bar-fill' });
    const bar = h('div', { class: 'ct-bar', 'data-indeterminate': 'true' }, fill);
    const item = h('span', { class: 'ct-progress-item ct-mono' });
    const count = h('span', { class: 'ct-progress-count' });
    Object.assign(this.refs, { progressTitle: title, progressBar: bar, progressFill: fill, progressItem: item, progressCount: count });

    return h(
      'div',
      { class: 'ct-body' },
      h(
        'div',
        { class: 'ct-progress', role: 'status', 'aria-live': 'polite' },
        title,
        bar,
        h('div', { class: 'ct-progress-meta' }, item, count),
      ),
      h(
        'div',
        { class: 'ct-actions' },
        h('button', { class: 'ct-btn ct-btn-danger', type: 'button', onclick: () => this.abort?.abort() }, 'Batalkan'),
      ),
    );
  }

  private renderResult(): HTMLElement {
    const r = this.result;
    if (!r) return h('div');
    const shown = r.failures.slice(0, 50);
    return h(
      'div',
      { class: 'ct-body' },
      h(
        'div',
        { class: 'ct-result-head', 'data-tone': r.tone },
        icon([...(r.tone === 'success' ? ICONS.check : ICONS.alert)], 20),
        r.title,
      ),
      r.lines.length > 0 && h('ul', { class: 'ct-result-lines' }, r.lines.map((l) => h('li', null, l))),
      shown.length > 0 &&
        h(
          'ol',
          { class: 'ct-failures' },
          shown.map((f) => h('li', null, h('span', { class: 'ct-mono' }, f.label), ` — ${f.message}`)),
          r.failures.length > shown.length && h('li', null, `…dan ${r.failures.length - shown.length} lainnya`),
        ),
      h('div', { class: 'ct-actions' }, h('button', { class: 'ct-btn ct-btn-primary', type: 'button', onclick: () => this.go('form') }, 'Selesai')),
    );
  }

  private renderDonate(): HTMLElement {
    return h(
      'div',
      { class: 'ct-body ct-donate' },
      h('img', { src: this.deps.qrisUrl, alt: 'QRIS donasi' }),
      h('div', null, 'Scan QRIS untuk mendukung pengembangan ekstensi ini.'),
      h('div', { class: 'ct-note' }, 'Donasi bersifat sukarela dan tidak terkait dengan data pajak Anda. Terima kasih!'),
      h('div', { class: 'ct-actions' }, h('button', { class: 'ct-btn ct-btn-ghost', type: 'button', onclick: () => this.go('form') }, 'Kembali')),
    );
  }

  private go(view: View): void {
    this.view = view;
    this.applyPendingPage();
    this.render();
  }

  // ---------------------------------------------------------- live updates

  private tableRows(): CoreTaxRow[] {
    return (this.page && this.deps.session.listFor(this.page)?.rows) || [];
  }

  private selectedRows(): CoreTaxRow[] {
    if (!this.page) return [];
    return matchSelectedRows(this.page, this.tableRows(), getSelectedTableRows());
  }

  private refreshStatus(): void {
    const snap = this.deps.session.snapshot(this.page);
    const tableCount = snap.list?.rows.length ?? 0;
    this.selectedCount = this.open ? this.selectedRows().length : this.selectedCount;

    const fabState = this.view === 'busy' ? 'busy' : snap.hasToken && snap.list ? 'ready' : snap.hasToken ? 'partial' : 'idle';
    this.fab.dataset.state = fabState;
    this.fab.title =
      fabState === 'ready'
        ? 'CoreTax Toolkit: siap'
        : fabState === 'busy'
          ? 'CoreTax Toolkit: sedang memproses'
          : 'CoreTax Toolkit: menunggu data tabel';

    const { chipToken, chipTable, chipSelected, hint } = this.refs;
    if (chipToken) {
      chipToken.dataset.ok = String(snap.hasToken);
      chipToken.textContent = snap.hasToken ? 'Sesi aktif' : 'Sesi belum tertangkap';
    }
    if (chipTable) {
      chipTable.dataset.ok = String(!!snap.list);
      chipTable.textContent = snap.list ? `${tableCount} baris di tabel` : 'Tabel belum dimuat';
    }
    if (chipSelected) chipSelected.textContent = `${this.selectedCount} dicentang`;
    if (hint) {
      const message = !snap.hasToken || !snap.list
        ? 'Klik "Cari" atau muat ulang tabel di halaman CoreTax agar ekstensi dapat membaca data.'
        : '';
      hint.textContent = message;
      hint.hidden = !message || this.view !== 'form';
    }

    const { countSelected, countTable, countSelectedInput } = this.refs;
    if (countSelected) countSelected.textContent = String(this.selectedCount);
    if (countTable) countTable.textContent = String(tableCount);
    if (countSelectedInput instanceof HTMLInputElement) countSelectedInput.disabled = this.selectedCount === 0;
  }

  private setProgress(title: string, done: number, total: number, label: string): void {
    const { progressTitle, progressBar, progressFill, progressItem, progressCount } = this.refs;
    if (progressTitle) progressTitle.textContent = title;
    if (progressBar) progressBar.dataset.indeterminate = String(total === 0);
    if (progressFill) progressFill.style.width = total > 0 ? `${Math.round((done / total) * 100)}%` : '';
    if (progressItem) progressItem.textContent = label;
    if (progressCount) progressCount.textContent = total > 0 ? `${done}/${total}` : '';
  }

  private updateSettings(patch: Partial<Settings>): void {
    Object.assign(this.deps.settings, patch);
    this.deps.onSettingsChange(this.deps.settings);
  }

  // ------------------------------------------------------------------ jobs

  private showResult(result: ResultModel): void {
    this.result = result;
    this.view = 'result';
    this.open = true;
    this.render();
  }

  private validate(): string | null {
    if (!this.page) return 'Halaman ini tidak didukung.';
    if (!this.deps.session.getToken()) return 'Sesi CoreTax belum tertangkap. Klik "Cari" atau muat ulang tabel terlebih dahulu.';
    if (!this.deps.session.listFor(this.page)) return 'Data tabel belum tertangkap. Klik "Cari" atau muat ulang tabel terlebih dahulu.';
    return null;
  }

  private failureList(page: PageDef, failures: QueueFailure<CoreTaxRow>[]) {
    return failures.map((f) => ({
      label: String(f.item[page.keyField] ?? f.item.RecordId ?? '?'),
      message: errorMessage(f.error),
    }));
  }

  /** Shared wrapper: switches to the progress view and handles errors uniformly. */
  private async runJob(title: string, job: (signal: AbortSignal) => Promise<ResultModel>): Promise<void> {
    const invalid = this.validate();
    if (invalid) {
      this.showResult({ tone: 'error', title: 'Belum bisa dimulai', lines: [invalid], failures: [] });
      return;
    }
    this.abort = new AbortController();
    this.view = 'busy';
    this.render();
    this.setProgress(title, 0, 0, '');
    try {
      this.showResult(await job(this.abort.signal));
    } catch (e) {
      if (isAbortError(e) || this.abort.signal.aborted) {
        this.showResult({ tone: 'warning', title: 'Dibatalkan', lines: ['Proses dihentikan sebelum ada file yang disimpan.'], failures: [] });
      } else {
        this.showResult({
          tone: 'error',
          title: e instanceof AuthError ? 'Sesi berakhir' : 'Gagal',
          lines: [errorMessage(e), ...(e instanceof AuthError ? ['Muat ulang tabel CoreTax, lalu coba lagi.'] : [])],
          failures: [],
        });
      }
    } finally {
      this.abort = null;
      this.refreshStatus();
    }
  }

  private async startPdf(): Promise<void> {
    const page = this.page;
    if (!page) return;
    const source = this.deps.settings.pdfSource;
    const period = { ...this.period };
    if (source === 'period') {
      const err = validatePeriod(period);
      if (err) return this.showResult({ tone: 'error', title: 'Periode tidak valid', lines: [err], failures: [] });
    }
    // Read the selection before the panel re-renders.
    const selected = source === 'selected' ? this.selectedRows() : [];
    if (source === 'selected' && selected.length === 0 && !this.validate()) {
      return this.showResult({
        tone: 'warning',
        title: 'Belum ada baris yang dicentang',
        lines: ['Centang dokumen di tabel CoreTax, atau pilih "Semua baris di halaman tabel".'],
        failures: [],
      });
    }

    await this.runJob('Menyiapkan…', async (signal) => {
      let rows: CoreTaxRow[];
      if (source === 'selected') rows = selected;
      else if (source === 'table') rows = this.tableRows();
      else {
        this.setProgress(`Mengambil daftar ${describePeriod(period)}…`, 0, 0, '');
        rows = await fetchPeriodRows(this.deps.api, this.deps.session.listFor(page)!, period, signal);
      }
      if (rows.length === 0) {
        return { tone: 'warning', title: 'Tidak ada dokumen', lines: ['Tidak ada dokumen yang cocok untuk diunduh.'], failures: [] };
      }

      const zip = this.deps.settings.pdfZip;
      const report = await downloadPdfs(this.deps.api, {
        page,
        rows,
        asZip: zip,
        delayMs: REQUEST_DELAY_MS.pdf,
        signal,
        onProgress: (p) => this.setProgress('Mengunduh PDF…', p.done, p.total, p.label),
      });

      const lines = [
        `Berhasil: ${report.saved} dari ${report.requested} dokumen`,
        `Waktu: ${seconds(report.durationMs)}`,
      ];
      if (report.zipName) lines.push(`File ZIP: ${report.zipName}`);
      if (report.cancelled) lines.push('Dibatalkan oleh pengguna; dokumen yang sudah terunduh tetap disimpan.');
      if (report.authFailed) lines.push('Sesi CoreTax berakhir di tengah proses. Muat ulang tabel lalu unduh sisanya.');

      const incomplete = report.failures.length > 0 || report.cancelled || report.authFailed;
      return {
        tone: report.saved === 0 ? 'error' : incomplete ? 'warning' : 'success',
        title: report.saved === 0 ? 'Tidak ada PDF yang tersimpan' : incomplete ? 'Selesai sebagian' : 'Unduhan selesai',
        lines,
        failures: this.failureList(page, report.failures),
      };
    });
  }

  private async startRaw(): Promise<void> {
    const page = this.page;
    if (!page) return;
    const period = { ...this.period };
    const err = validatePeriod(period);
    if (err) return this.showResult({ tone: 'error', title: 'Periode tidak valid', lines: [err], failures: [] });

    await this.runJob(`Mengambil data ${describePeriod(period)}…`, async (signal) => {
      const capture = this.deps.session.listFor(page)!;
      const report = await exportRaw(this.deps.api, {
        page,
        capture,
        period,
        format: this.deps.settings.rawFormat,
        includeDetails: this.deps.settings.rawDetails && !!page.detail,
        columns: this.deps.settings.rawColumns === 'summary' ? page.columns : undefined,
        delayMs: REQUEST_DELAY_MS.detail,
        signal,
        onProgress: (p) =>
          this.setProgress(p.phase === 'list' ? p.label : 'Mengambil detail faktur…', p.done, p.total, p.phase === 'list' ? '' : p.label),
      });

      const lines = report.files.map((f) => `${f.name} — ${f.records} record, ${f.sizeKb} KB`);
      lines.push(`Waktu: ${seconds(report.durationMs)}`);
      if (report.cancelled) lines.push('Detail dibatalkan; detail yang sudah terambil tetap disimpan.');
      if (report.authFailed) lines.push('Sesi CoreTax berakhir saat mengambil detail.');

      const incomplete = report.detailFailures.length > 0 || report.cancelled || report.authFailed;
      return {
        tone: incomplete ? 'warning' : 'success',
        title: incomplete ? 'Selesai sebagian' : 'Data berhasil diunduh',
        lines,
        failures: this.failureList(page, report.detailFailures),
      };
    });
  }
}
