import test from "node:test";
import assert from "node:assert/strict";
import { callSrezaiApi, SrezaiApiError, apiUrl } from "../lib/api.js";

const KEY = "srz_live_TEST_SECRET_123";

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

test("callSrezaiApi posts JSON to the configured base URL with the bearer key", async () => {
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { url, init };
    return jsonResponse({ results: [] });
  };
  const result = await callSrezaiApi({
    baseURL: "https://srezai.test/",
    apiKey: KEY,
    path: "/api/v1/search",
    body: { query: "hello", num: 3 },
    fetchImpl,
  });
  assert.deepEqual(result, { results: [] });
  assert.equal(seen.url, "https://srezai.test/api/v1/search");
  assert.equal(seen.init.method, "POST");
  assert.equal(seen.init.headers.Authorization, `Bearer ${KEY}`);
  assert.equal(seen.init.headers["Content-Type"], "application/json");
  assert.match(seen.init.headers["User-Agent"], /^dsh-srezai\//);
  assert.equal(seen.init.body, JSON.stringify({ query: "hello", num: 3 }));
  assert.ok(seen.init.signal instanceof AbortSignal);
});

test("callSrezaiApi retries a transient 429 and then succeeds", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    if (calls === 1) return jsonResponse({ code: "rate_limited", detail: "slow down" }, 429);
    return jsonResponse({ ok: true });
  };
  const result = await callSrezaiApi({
    baseURL: "https://srezai.test",
    apiKey: KEY,
    path: "/api/v1/search",
    body: { query: "x" },
    fetchImpl,
    retry: { maxRetries: 1, baseDelayMs: 1, maxDelayMs: 5 },
  });
  assert.deepEqual(result, { ok: true });
  assert.equal(calls, 2);
});

test("callSrezaiApi does not retry a client error and reports the upstream detail", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return jsonResponse({ code: "bad_request", error_type: "invalid_url", detail_en: "The page address is malformed." }, 400);
  };
  await assert.rejects(
    () =>
      callSrezaiApi({
        baseURL: "https://srezai.test",
        apiKey: KEY,
        path: "/api/v1/read",
        body: { url: "bad" },
        fetchImpl,
        retry: { maxRetries: 3, baseDelayMs: 1, maxDelayMs: 5 },
      }),
    (error) => {
      assert.ok(error instanceof SrezaiApiError);
      assert.equal(error.status, 400);
      assert.equal(error.code, "invalid_url");
      assert.match(error.message, /malformed/);
      assert.doesNotMatch(error.message, new RegExp(KEY));
      return true;
    },
  );
  assert.equal(calls, 1);
});

test("callSrezaiApi reports its own deadline as a timeout", async () => {
  const fetchImpl = (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => {
        reject(new DOMException("The operation was aborted.", "AbortError"));
      });
    });
  await assert.rejects(
    () =>
      callSrezaiApi({
        baseURL: "https://srezai.test",
        apiKey: KEY,
        path: "/api/v1/search",
        body: { query: "x" },
        timeoutMs: 25,
        fetchImpl,
        retry: { maxRetries: 0, baseDelayMs: 1, maxDelayMs: 5 },
      }),
    (error) => {
      assert.ok(error instanceof SrezaiApiError);
      assert.equal(error.kind, "timeout");
      return true;
    },
  );
});

test("callSrezaiApi maps a caller abort to kind aborted", async () => {
  const controller = new AbortController();
  const fetchImpl = (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => {
        reject(new DOMException("The operation was aborted.", "AbortError"));
      });
    });
  const pending = callSrezaiApi({
    baseURL: "https://srezai.test",
    apiKey: KEY,
    path: "/api/v1/search",
    body: { query: "x" },
    signal: controller.signal,
    fetchImpl,
    retry: { maxRetries: 1, baseDelayMs: 1, maxDelayMs: 5 },
  });
  controller.abort("stop");
  await assert.rejects(pending, (error) => {
    assert.ok(error instanceof SrezaiApiError);
    assert.equal(error.kind, "aborted");
    return true;
  });
});

test("apiUrl rejects non-http protocols", () => {
  assert.throws(
    () => apiUrl("ftp://srezai.test", "/api/v1/search"),
    (error) => error instanceof SrezaiApiError && /http or https/.test(error.message),
  );
});
