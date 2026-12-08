import type { PageDef } from './pages';
import type { CoreTaxRow, ListRequestBody } from './types';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    /** Worth retrying: network failure, 429 or 5xx. */
    readonly transient: boolean,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** The bearer token was missing or rejected: the user has to reload the table. */
export class AuthError extends ApiError {
  constructor(message = 'Sesi CoreTax berakhir atau token belum tertangkap.') {
    super(message, 401, false);
    this.name = 'AuthError';
  }
}

export const isAbortError = (e: unknown): boolean =>
  e instanceof DOMException && e.name === 'AbortError';

export interface ApiOptions {
  getToken: () => string | null;
  /** Called on 401/403 so the session can drop the stale token. */
  onUnauthorized?: () => void;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  retries?: number;
  retryBaseDelayMs?: number;
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function extractRows(json: unknown): CoreTaxRow[] {
  if (Array.isArray(json)) return json as CoreTaxRow[];
  const obj = json as { Payload?: { Data?: unknown }; Data?: unknown } | null;
  if (Array.isArray(obj?.Payload?.Data)) return obj.Payload.Data as CoreTaxRow[];
  if (Array.isArray(obj?.Data)) return obj.Data as CoreTaxRow[];
  throw new ApiError('Format respons daftar tidak dikenali.', null, false);
}

/**
 * Thin client for the CoreTax endpoints the extension calls, authenticated
 * with the bearer token captured from the portal's own requests.
 */
export class CoreTaxApi {
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly retries: number;
  private readonly retryBaseDelayMs: number;

  constructor(private readonly opts: ApiOptions) {
    this.fetchImpl = opts.fetchImpl ?? ((...args) => fetch(...args));
    this.timeoutMs = opts.timeoutMs ?? 60_000;
    this.retries = opts.retries ?? 2;
    this.retryBaseDelayMs = opts.retryBaseDelayMs ?? 1_000;
  }

  /** Every record for the request, without paging (`Rows: 0`). */
  async listAll(url: string, body: ListRequestBody, signal?: AbortSignal): Promise<CoreTaxRow[]> {
    return extractRows(await this.postJson(url, body, {}, signal));
  }

  /** Full detail document of one e-Faktur record. */
  async detail(page: PageDef, row: CoreTaxRow, listBody: ListRequestBody | null, signal?: AbortSignal): Promise<unknown> {
    if (!page.detail) throw new ApiError(`${page.label} tidak memiliki endpoint detail.`, null, false);
    const json = await this.postJson(page.detail.endpoint, page.detail.buildBody(row, listBody), {}, signal);
    if (!(json as { Payload?: { FormData?: unknown } })?.Payload?.FormData) {
      throw new ApiError('Respons detail tidak berisi FormData.', null, false);
    }
    return json;
  }

  /** PDF bytes of one document. */
  async pdf(page: PageDef, row: CoreTaxRow, signal?: AbortSignal): Promise<Uint8Array> {
    const json = (await this.postJson(
      page.pdf.endpoint,
      page.pdf.buildPayload(row),
      { 'x-security-request': 'required', 'x-dgt-code': page.pdf.dgtCode },
      signal,
    )) as { Content?: string; Payload?: { Message?: { Data?: string } } };

    const b64 = json?.Content ?? json?.Payload?.Message?.Data;
    if (!b64) throw new ApiError('Respons tidak berisi file PDF.', null, false);
    return decodeBase64(b64);
  }

  private async postJson(
    url: string,
    body: unknown,
    extraHeaders: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<unknown> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= this.retries; attempt++) {
      if (attempt > 0) await sleep(this.retryBaseDelayMs * attempt, signal);
      try {
        return await this.postOnce(url, body, extraHeaders, signal);
      } catch (e) {
        lastError = e;
        if (isAbortError(e) || !(e instanceof ApiError) || !e.transient) throw e;
      }
    }
    throw lastError;
  }

  private async postOnce(
    url: string,
    body: unknown,
    extraHeaders: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const token = this.opts.getToken();
    if (!token) throw new AuthError('Token belum tertangkap. Muat ulang/cari data di tabel CoreTax terlebih dahulu.');

    const timeout = AbortSignal.timeout(this.timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

    let resp: Response;
    try {
      resp = await this.fetchImpl(url, {
        method: 'POST',
        credentials: 'include',
        headers: {
          Accept: 'application/json, text/plain, */*',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          ...extraHeaders,
        },
        body: JSON.stringify(body),
        signal: combined,
      });
    } catch (e) {
      if (signal?.aborted) throw signal.reason ?? e;
      if (timeout.aborted) throw new ApiError('Server CoreTax tidak merespons (timeout).', null, true);
      throw new ApiError(`Gagal terhubung ke CoreTax: ${(e as Error).message}`, null, true);
    }

    if (resp.status === 401 || resp.status === 403) {
      this.opts.onUnauthorized?.();
      throw new AuthError();
    }
    if (!resp.ok) {
      const text = await resp.text().catch(() => '');
      const detail = text.length > 200 ? `${text.slice(0, 200)}…` : text;
      throw new ApiError(
        `HTTP ${resp.status} ${resp.statusText}${detail ? ` — ${detail}` : ''}`,
        resp.status,
        resp.status === 429 || resp.status >= 500,
      );
    }
    try {
      return await resp.json();
    } catch {
      throw new ApiError('Respons server bukan JSON yang valid.', resp.status, false);
    }
  }
}
