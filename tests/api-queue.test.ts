import { describe, expect, it, vi } from 'vitest';
import { ApiError, AuthError, CoreTaxApi } from '@/core/api';
import { PAGES } from '@/core/pages';
import { runQueue } from '@/core/queue';

const inputTax = PAGES.find((p) => p.id === 'input-tax')!;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function makeApi(fetchImpl: typeof fetch, token: string | null = 'tok') {
  const onUnauthorized = vi.fn();
  const api = new CoreTaxApi({ getToken: () => token, onUnauthorized, fetchImpl, retryBaseDelayMs: 1 });
  return { api, onUnauthorized };
}

describe('CoreTaxApi', () => {
  it('sends the bearer token and DJP headers for PDFs, and decodes base64', async () => {
    const fetchImpl = vi.fn(async () => json({ Content: btoa('%PDF-1.7') }));
    const { api } = makeApi(fetchImpl as unknown as typeof fetch);
    const bytes = await api.pdf(inputTax, { RecordId: 'r' });
    expect(new TextDecoder().decode(bytes)).toBe('%PDF-1.7');

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(inputTax.pdf.endpoint);
    expect(init.headers).toMatchObject({ Authorization: 'Bearer tok', 'x-dgt-code': 'yAQAAA==', 'x-security-request': 'required' });
    expect(init.credentials).toBe('include');
  });

  it('accepts the alternate Payload.Message.Data PDF shape', async () => {
    const { api } = makeApi((async () => json({ Payload: { Message: { Data: btoa('x') } } })) as unknown as typeof fetch);
    expect(new TextDecoder().decode(await api.pdf(inputTax, {}))).toBe('x');
  });

  it('retries transient errors, then succeeds', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response('busy', { status: 503 }))
      .mockResolvedValueOnce(json({ Payload: { Data: [{ a: 1 }] } }));
    const { api } = makeApi(fetchImpl);
    expect(await api.listAll('u', {})).toEqual([{ a: 1 }]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('does not retry client errors', async () => {
    const fetchImpl = vi.fn(async () => new Response('bad', { status: 400 }));
    const { api } = makeApi(fetchImpl as unknown as typeof fetch);
    await expect(api.listAll('u', {})).rejects.toBeInstanceOf(ApiError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('maps 401 to AuthError and drops the token', async () => {
    const { api, onUnauthorized } = makeApi((async () => new Response('', { status: 401 })) as unknown as typeof fetch);
    await expect(api.listAll('u', {})).rejects.toBeInstanceOf(AuthError);
    expect(onUnauthorized).toHaveBeenCalled();
  });

  it('refuses to call without a token', async () => {
    const fetchImpl = vi.fn();
    const { api } = makeApi(fetchImpl, null);
    await expect(api.listAll('u', {})).rejects.toBeInstanceOf(AuthError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('builds detail requests from the captured list body', async () => {
    const fetchImpl = vi.fn(async () => json({ Payload: { FormData: '{}' } }));
    const { api } = makeApi(fetchImpl as unknown as typeof fetch);
    await api.detail(inputTax, { RecordId: 'r1' }, { TaxpayerAggregateIdentifier: 'tp' });
    const init = (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(JSON.parse(init.body as string)).toEqual({ RecordIdentifier: 'r1', TaxpayerAggregateIdentifier: 'tp', EinvoiceVATStatus: 'VAT_VAT' });
  });
});

describe('runQueue', () => {
  it('collects per-item failures and keeps going', async () => {
    const result = await runQueue([1, 2, 3], async (n) => {
      if (n === 2) throw new Error('nope');
      return n * 10;
    }, { delayMs: 0 });
    expect(result.results.map((r) => r.value)).toEqual([10, 30]);
    expect(result.failures.map((f) => f.item)).toEqual([2]);
    expect(result.cancelled).toBe(false);
  });

  it('stops on an auth error', async () => {
    const worker = vi.fn(async (n: number) => {
      if (n === 2) throw new AuthError();
      return n;
    });
    const result = await runQueue([1, 2, 3, 4], worker, { delayMs: 0 });
    expect(result.authFailed).toBe(true);
    expect(worker).toHaveBeenCalledTimes(2);
  });

  it('stops when cancelled, also during the delay', async () => {
    const controller = new AbortController();
    const seen: number[] = [];
    const result = await runQueue(
      [1, 2, 3],
      async (n) => {
        seen.push(n);
        if (n === 1) setTimeout(() => controller.abort(), 5);
      },
      { delayMs: 50, signal: controller.signal },
    );
    expect(result.cancelled).toBe(true);
    expect(seen).toEqual([1]);
  });

  it('reports progress ending at total', async () => {
    const progress: number[] = [];
    await runQueue(['a', 'b'], async () => undefined, { delayMs: 0, onProgress: (p) => progress.push(p.done) });
    expect(progress).toEqual([0, 1, 2]);
  });
});
