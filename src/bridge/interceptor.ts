import { isPortalApiUrl } from '@/core/endpoints';
import type { CoreTaxRow, ListRequestBody } from '@/core/types';
import { BRIDGE_CHANNEL, parseBridgeMessage, postBridgeMessage, type ListMessage } from './protocol';

/**
 * Network observer installed in the page's MAIN world.
 *
 * It only *observes* the portal's own traffic (it never changes a request or
 * a response) and forwards two things to the content script:
 *   - the latest bearer token on any portal API request
 *   - every portal API response that carries `Payload.Data[]`
 *
 * Deciding which response is the current page's list is left to the content
 * script (`isListUrlFor`), so this file stays small and policy-free.
 *
 * Differences from the old interceptors:
 *   - XHR is patched on the prototype instead of replacing the
 *     `XMLHttpRequest` constructor, so `instanceof XMLHttpRequest` and
 *     `XMLHttpRequest.DONE` keep working for the portal.
 *   - fetch handles `Request` objects and `URL` inputs, not only strings.
 *   - The token regex is correct (`/^Bearer\s+/`); one old copy used
 *     `/^Bearer\\s*\/` which never matched.
 *   - Nothing is stored on `window`; captured state lives in this closure.
 */

const INSTALLED = Symbol.for('coretax-toolkit.interceptor');
const MAX_REPLAY_LISTS = 5;

type Captured = Omit<ListMessage, 'channel' | 'kind'>;

export function installInterceptor(): void {
  const w = window as unknown as Record<symbol, boolean>;
  if (w[INSTALLED]) return;
  w[INSTALLED] = true;

  let lastToken: string | null = null;
  const recentLists: Captured[] = [];

  const absoluteUrl = (input: string | URL): string => {
    try {
      return new URL(String(input), location.href).href;
    } catch {
      return String(input);
    }
  };

  const reportToken = (authorization: string | null | undefined) => {
    if (!authorization || !/^\s*Bearer\s+/i.test(authorization)) return;
    const token = authorization.replace(/^\s*Bearer\s+/i, '').trim();
    if (!token || token === lastToken) return;
    lastToken = token;
    postBridgeMessage({ channel: BRIDGE_CHANNEL, kind: 'token', token });
  };

  const reportList = (url: string, requestBody: ListRequestBody | null, json: unknown) => {
    const rows = (json as { Payload?: { Data?: unknown } } | null)?.Payload?.Data;
    if (!Array.isArray(rows)) return;
    const captured: Captured = { url, requestBody, rows: rows as CoreTaxRow[] };
    recentLists.push(captured);
    if (recentLists.length > MAX_REPLAY_LISTS) recentLists.shift();
    postBridgeMessage({ channel: BRIDGE_CHANNEL, kind: 'list', ...captured });
  };

  const parseBody = (text: string | null | undefined): ListRequestBody | null => {
    if (!text) return null;
    try {
      const parsed: unknown = JSON.parse(text);
      return typeof parsed === 'object' && parsed !== null ? (parsed as ListRequestBody) : null;
    } catch {
      return null;
    }
  };

  // Replay for a content script that started listening after we captured.
  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    if (parseBridgeMessage(event.data)?.kind !== 'replay') return;
    if (lastToken) postBridgeMessage({ channel: BRIDGE_CHANNEL, kind: 'token', token: lastToken });
    for (const list of recentLists) postBridgeMessage({ channel: BRIDGE_CHANNEL, kind: 'list', ...list });
  });

  // ---------------------------------------------------------------- fetch
  const originalFetch = window.fetch;
  window.fetch = async function patchedFetch(this: unknown, input: RequestInfo | URL, init?: RequestInit) {
    let url = '';
    let bodyPromise: Promise<string | null> = Promise.resolve(null);
    try {
      const request = input instanceof Request ? input : null;
      url = absoluteUrl(request ? request.url : (input as string | URL));
      if (isPortalApiUrl(url)) {
        const headers = new Headers(init?.headers ?? request?.headers);
        reportToken(headers.get('Authorization'));
        if (typeof init?.body === 'string') bodyPromise = Promise.resolve(init.body);
        else if (init?.body instanceof Blob) bodyPromise = init.body.text();
        else if (request && !init?.body) bodyPromise = request.clone().text().catch(() => null);
      }
    } catch {
      /* never interfere with the portal's request */
    }

    const response = await originalFetch.call(this, input, init);

    if (url && isPortalApiUrl(url)) {
      void (async () => {
        try {
          const json: unknown = await response.clone().json();
          reportList(url, parseBody(await bodyPromise), json);
        } catch {
          /* non-JSON response: ignore */
        }
      })();
    }
    return response;
  } as typeof fetch;

  // ------------------------------------------------------------------ XHR
  interface XhrMeta {
    url: string;
    body: Promise<string | null>;
  }
  const meta = new WeakMap<XMLHttpRequest, XhrMeta>();
  const proto = XMLHttpRequest.prototype;
  const originalOpen = proto.open;
  const originalSetHeader = proto.setRequestHeader;
  const originalSend = proto.send;

  proto.open = function patchedOpen(this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
    try {
      const absolute = absoluteUrl(url);
      if (isPortalApiUrl(absolute)) meta.set(this, { url: absolute, body: Promise.resolve(null) });
      else meta.delete(this);
    } catch {
      /* ignore */
    }
    return (originalOpen as (...a: unknown[]) => void).call(this, method, url, ...rest);
  } as typeof proto.open;

  proto.setRequestHeader = function patchedSetHeader(this: XMLHttpRequest, name: string, value: string) {
    try {
      if (meta.has(this) && name.toLowerCase() === 'authorization') reportToken(value);
    } catch {
      /* ignore */
    }
    return originalSetHeader.call(this, name, value);
  };

  proto.send = function patchedSend(this: XMLHttpRequest, body?: Document | XMLHttpRequestBodyInit | null) {
    const m = meta.get(this);
    if (m) {
      try {
        if (typeof body === 'string') m.body = Promise.resolve(body);
        else if (body instanceof Blob) m.body = body.text().catch(() => null);
      } catch {
        /* ignore */
      }
      this.addEventListener('load', () => {
        void (async () => {
          try {
            let json: unknown;
            if (this.responseType === 'json') json = this.response;
            else if (this.responseType === '' || this.responseType === 'text') json = JSON.parse(this.responseText);
            else return;
            reportList(m.url, parseBody(await m.body), json);
          } catch {
            /* non-JSON response: ignore */
          }
        })();
      });
    }
    return originalSend.call(this, body);
  };
}
