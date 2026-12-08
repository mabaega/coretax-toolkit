import { isListUrlFor, type PageDef } from './pages';
import type { CoreTaxRow, ListRequestBody } from './types';

/** The portal's most recent list request/response, as seen by the interceptor. */
export interface ListCapture {
  url: string;
  requestBody: ListRequestBody | null;
  rows: CoreTaxRow[];
  capturedAt: number;
}

export interface SessionSnapshot {
  hasToken: boolean;
  tokenCapturedAt: number | null;
  list: ListCapture | null;
}

type Listener = () => void;

/** Keep at most this many list captures (one per distinct list URL). */
const MAX_LISTS = 20;

/**
 * Everything captured from the portal's own traffic, held in the isolated
 * content-script world (never on `window`, unlike the old `window.captured`).
 *
 * List captures are keyed by URL and looked up *per page*. In the old code a
 * single global `invoiceList` survived SPA navigation, so after moving from
 * "Pajak Masukan" to "Pajak Keluaran" the previous page's records could be
 * combined with the new page's download payload.
 */
export class SessionStore {
  private token: string | null = null;
  private tokenAt: number | null = null;
  private readonly lists = new Map<string, ListCapture>();
  private readonly listeners = new Set<Listener>();

  setToken(token: string): void {
    const clean = token.replace(/^\s*Bearer\s+/i, '').trim();
    if (!clean || clean === this.token) return;
    this.token = clean;
    this.tokenAt = Date.now();
    this.emit();
  }

  getToken(): string | null {
    return this.token;
  }

  /** Forget the token, e.g. after the server rejected it with 401. */
  clearToken(): void {
    if (this.token === null) return;
    this.token = null;
    this.tokenAt = null;
    this.emit();
  }

  recordList(capture: Omit<ListCapture, 'capturedAt'>): void {
    this.lists.delete(capture.url); // re-insert so Map order == recency
    this.lists.set(capture.url, { ...capture, capturedAt: Date.now() });
    while (this.lists.size > MAX_LISTS) {
      const oldest = this.lists.keys().next().value;
      if (oldest === undefined) break;
      this.lists.delete(oldest);
    }
    this.emit();
  }

  /** Most recent list capture that belongs to `page`. */
  listFor(page: PageDef): ListCapture | null {
    let latest: ListCapture | null = null;
    for (const capture of this.lists.values()) {
      if (isListUrlFor(page, capture.url) && (!latest || capture.capturedAt >= latest.capturedAt)) {
        latest = capture;
      }
    }
    return latest;
  }

  snapshot(page: PageDef | null): SessionSnapshot {
    return {
      hasToken: this.token !== null,
      tokenCapturedAt: this.tokenAt,
      list: page ? this.listFor(page) : null,
    };
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }
}
