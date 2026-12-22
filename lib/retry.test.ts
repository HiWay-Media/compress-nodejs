// node:test. Run, for example: tsc lib/retry.ts lib/retry.test.ts --outDir /tmp/t --module commonjs --target es2020 --types node && node --test /tmp/t/retry.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchWithRetry, isRetryableStatus } from "./retry";

function fake(results: Array<number | Error>) {
  let clock = 0;
  const sleeps: number[] = [];
  const logs: string[] = [];
  let calls = 0;
  const options = {
    fetchFn: async () => {
      const r = results[Math.min(calls, results.length - 1)];
      calls++;
      if (r instanceof Error) {
        throw r;
      }
      return new Response(null, { status: r });
    },
    sleep: async (ms: number) => {
      sleeps.push(ms);
      clock += ms;
    },
    now: () => clock,
    log: (m: string) => {
      logs.push(m);
    },
  };
  return { options, sleeps, logs, calls: () => calls, clock: () => clock };
}

test("survives a MinIO restart: refused, 503, then 200", async () => {
  const f = fake([new TypeError("fetch failed"), 503, 200]);
  const res = await fetchWithRetry("http://s3/b/k", { method: "PUT", body: "x" }, f.options);
  assert.equal(res.status, 200);
  assert.equal(f.calls(), 3);
  assert.deepEqual(f.sleeps, [1000, 2000]);
  assert.equal(f.logs.length, 3);
});

test("4xx is returned at once", async () => {
  const f = fake([403]);
  const res = await fetchWithRetry("http://s3/b/k", { method: "PUT", body: "x" }, f.options);
  assert.equal(res.status, 403);
  assert.equal(f.calls(), 1);
  assert.deepEqual(f.sleeps, []);
});

test("keeps retrying for at least 30 s, then returns the last 503", async () => {
  const f = fake([503]);
  const res = await fetchWithRetry("http://s3/b/k", { method: "PUT", body: "x" }, f.options);
  assert.equal(res.status, 503);
  assert.ok(f.clock() >= 30_000, `retried only for ${f.clock()} ms`);
  assert.ok(f.clock() <= 60_000, `retried beyond the budget: ${f.clock()} ms`);
  assert.ok(f.sleeps.every((s) => s <= 10_000));
});

test("network error until the end is thrown", async () => {
  const f = fake([new TypeError("fetch failed")]);
  await assert.rejects(fetchWithRetry("http://s3/b/k", { method: "PUT", body: "x" }, f.options), TypeError);
});

test("retryable statuses", () => {
  assert.ok(isRetryableStatus(503));
  assert.ok(isRetryableStatus(500));
  assert.ok(isRetryableStatus(429));
  assert.ok(!isRetryableStatus(404));
  assert.ok(!isRetryableStatus(200));
});
