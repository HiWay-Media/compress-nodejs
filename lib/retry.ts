/**
 * fetch with retries for uploads to MinIO.
 *
 * A MinIO restart is about 3 s down plus a 503 while it shuts down: a single
 * fetch fails on it. fetchWithRetry repeats the request on network errors,
 * 429 and 5xx, waiting firstWaitMs and doubling up to maxWaitMs, for at most
 * budgetMs (default 60 s), and logs every retry. Any other answer (2xx, 3xx,
 * 4xx) is returned at once.
 *
 * The body must be re-sendable (string, Blob/File, ArrayBuffer): a stream can
 * be read only once.
 */
export interface RetryOptions {
  budgetMs?: number;
  firstWaitMs?: number;
  maxWaitMs?: number;
  fetchFn?: (url: string, init?: RequestInit) => Promise<Response>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  log?: (message: string) => void;
}

export const DEFAULT_BUDGET_MS = 60_000;
export const DEFAULT_FIRST_WAIT_MS = 1_000;
export const DEFAULT_MAX_WAIT_MS = 10_000;

export function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

export async function fetchWithRetry(
  url: string,
  init: RequestInit,
  options: RetryOptions = {}
): Promise<Response> {
  const budget = options.budgetMs ?? DEFAULT_BUDGET_MS;
  const maxWait = options.maxWaitMs ?? DEFAULT_MAX_WAIT_MS;
  const doFetch = options.fetchFn ?? ((u: string, i?: RequestInit) => fetch(u, i));
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? (() => Date.now());
  const log = options.log ?? ((message: string) => console.warn(message));

  const start = now();
  let wait = options.firstWaitMs ?? DEFAULT_FIRST_WAIT_MS;
  for (let attempt = 1; ; attempt++) {
    let response: Response | undefined;
    let error: unknown;
    try {
      response = await doFetch(url, init);
    } catch (e) {
      error = e;
    }
    if (response && !isRetryableStatus(response.status)) {
      if (attempt > 1) {
        log(`upload ok at attempt ${attempt} after ${now() - start} ms`);
      }
      return response;
    }
    const reason = response ? `HTTP ${response.status}` : String(error);
    const elapsed = now() - start;
    if (elapsed + wait > budget) {
      log(`upload failed after ${attempt} attempts in ${elapsed} ms, giving up: ${reason}`);
      if (response) {
        return response;
      }
      throw error;
    }
    log(`upload attempt ${attempt} failed (${reason}), retry in ${wait} ms`);
    await sleep(wait);
    wait = Math.min(wait * 2, maxWait);
  }
}
