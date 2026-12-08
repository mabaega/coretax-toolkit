import { AuthError, isAbortError, sleep } from './api';

export interface QueueProgress<T> {
  done: number;
  total: number;
  current: T;
  ok: number;
  failed: number;
}

export interface QueueFailure<T> {
  item: T;
  error: unknown;
}

export interface QueueResult<T, R> {
  results: { item: T; value: R }[];
  failures: QueueFailure<T>[];
  cancelled: boolean;
  /** Stopped early because the session token is no longer valid. */
  authFailed: boolean;
}

export interface QueueOptions<T> {
  /** Pause between requests, to stay polite to the DJP servers. */
  delayMs: number;
  signal?: AbortSignal;
  onProgress?: (p: QueueProgress<T>) => void;
}

/**
 * Process items one at a time, collecting per-item failures instead of
 * aborting the whole batch. Stops early on cancellation, and on an
 * authentication error, since every following request would fail the same way.
 *
 * Sequential on purpose: CoreTax is a shared government system and the
 * original extensions ran one request at a time without being blocked.
 */
export async function runQueue<T, R>(
  items: readonly T[],
  worker: (item: T, signal?: AbortSignal) => Promise<R>,
  opts: QueueOptions<T>,
): Promise<QueueResult<T, R>> {
  const result: QueueResult<T, R> = { results: [], failures: [], cancelled: false, authFailed: false };

  for (let i = 0; i < items.length; i++) {
    const item = items[i] as T;
    if (opts.signal?.aborted) {
      result.cancelled = true;
      break;
    }
    opts.onProgress?.({ done: i, total: items.length, current: item, ok: result.results.length, failed: result.failures.length });

    try {
      result.results.push({ item, value: await worker(item, opts.signal) });
    } catch (error) {
      if (isAbortError(error) || opts.signal?.aborted) {
        result.cancelled = true;
        break;
      }
      result.failures.push({ item, error });
      if (error instanceof AuthError) {
        result.authFailed = true;
        break;
      }
    }

    if (i < items.length - 1 && opts.delayMs > 0) {
      try {
        await sleep(opts.delayMs, opts.signal);
      } catch {
        result.cancelled = true;
        break;
      }
    }
  }

  if (!result.cancelled && !result.authFailed && items.length > 0) {
    const last = items[items.length - 1] as T;
    opts.onProgress?.({ done: items.length, total: items.length, current: last, ok: result.results.length, failed: result.failures.length });
  }
  return result;
}
