import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { installInterceptor } from '@/bridge/interceptor';
import { BRIDGE_CHANNEL, parseBridgeMessage, type BridgeMessage } from '@/bridge/protocol';

describe('parseBridgeMessage', () => {
  it('rejects foreign and malformed messages', () => {
    expect(parseBridgeMessage(null)).toBeNull();
    expect(parseBridgeMessage({ kind: 'token', token: 'x' })).toBeNull();
    expect(parseBridgeMessage({ channel: BRIDGE_CHANNEL, kind: 'token', token: 42 })).toBeNull();
    expect(parseBridgeMessage({ channel: BRIDGE_CHANNEL, kind: 'list', url: 'u', rows: 'nope' })).toBeNull();
    expect(parseBridgeMessage({ channel: BRIDGE_CHANNEL, kind: 'other' })).toBeNull();
  });

  it('drops non-object rows and non-object bodies', () => {
    expect(
      parseBridgeMessage({ channel: BRIDGE_CHANNEL, kind: 'list', url: 'u', requestBody: 'str', rows: [{ a: 1 }, 5, null] }),
    ).toEqual({ channel: BRIDGE_CHANNEL, kind: 'list', url: 'u', requestBody: null, rows: [{ a: 1 }] });
  });
});

describe('interceptor (fetch path)', () => {
  const posted: BridgeMessage[] = [];
  const LIST_URL = 'https://coretaxdjp.pajak.go.id/einvoiceportal/api/inputinvoice/list';

  beforeAll(() => {
    vi.spyOn(window, 'postMessage').mockImplementation((msg: unknown) => {
      const parsed = parseBridgeMessage(msg);
      if (parsed) posted.push(parsed);
    });
    window.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes('/list')) {
        return new Response(JSON.stringify({ Payload: { Data: [{ TaxInvoiceNumber: '0400' }] } }), {
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('<html>', { headers: { 'Content-Type': 'text/html' } });
    }) as unknown as typeof fetch;
    installInterceptor();
    installInterceptor(); // idempotent
  });

  afterEach(() => {
    posted.length = 0;
  });

  const flush = () => new Promise((r) => setTimeout(r, 20));

  it('reports the token and the list response, leaving the response readable', async () => {
    const resp = await fetch(LIST_URL, {
      method: 'POST',
      headers: { Authorization: 'Bearer secret-token' },
      body: JSON.stringify({ Rows: 10, Filters: [] }),
    });
    expect(await resp.json()).toEqual({ Payload: { Data: [{ TaxInvoiceNumber: '0400' }] } });
    await flush();

    expect(posted).toContainEqual({ channel: BRIDGE_CHANNEL, kind: 'token', token: 'secret-token' });
    expect(posted).toContainEqual({
      channel: BRIDGE_CHANNEL,
      kind: 'list',
      url: LIST_URL,
      requestBody: { Rows: 10, Filters: [] },
      rows: [{ TaxInvoiceNumber: '0400' }],
    });
  });

  it('handles Request objects', async () => {
    await fetch(new Request(LIST_URL, { method: 'POST', headers: { Authorization: 'Bearer other' }, body: '{"Rows":5}' }));
    await flush();
    expect(posted.find((m) => m.kind === 'token')).toMatchObject({ token: 'other' });
    expect(posted.find((m) => m.kind === 'list')).toMatchObject({ requestBody: { Rows: 5 } });
  });

  it('ignores requests outside the CoreTax APIs', async () => {
    await fetch('https://coretaxdjp.pajak.go.id/assets/list', { headers: { Authorization: 'Bearer leak' } });
    await flush();
    expect(posted).toEqual([]);
  });

  it('replays captured state on request', async () => {
    window.dispatchEvent(new MessageEvent('message', { data: { channel: BRIDGE_CHANNEL, kind: 'replay' }, source: window }));
    await flush();
    expect(posted.some((m) => m.kind === 'token')).toBe(true);
    expect(posted.some((m) => m.kind === 'list')).toBe(true);
  });

  it('keeps XMLHttpRequest identity intact', () => {
    expect(new XMLHttpRequest()).toBeInstanceOf(XMLHttpRequest);
    expect(XMLHttpRequest.DONE).toBe(4);
  });
});
