import test from "node:test";
import assert from "node:assert/strict";
import { SrezaiFetchProvider, SrezaiSearchProvider, mapSearchSources } from "../lib/provider.js";

const KEY = "srz_live_TEST_SECRET_123";

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function options(overrides = {}) {
  return {
    apiKey: KEY,
    apiKeyEnv: "SREZAI_API_KEY",
    baseURL: "https://srezai.test",
    timeoutMs: 5_000,
    searchCount: 8,
    fetchMaxChars: 20_000,
    ...overrides,
  };
}

test("search maps srezai rows to citeable sources and requests the seam's limit", async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, body: JSON.parse(init.body) });
    return jsonResponse({
      query: "q",
      results: [
        {
          title: "First result",
          url: "https://example.com/a",
          content: "  First   page text  ",
          publishedDate: "2026-12-18",
        },
        {
          title: "Duplicate",
          url: "https://example.com/a",
          content: "duplicate",
        },
        { title: "Not http", url: "ftp://example.com/file", content: "skip" },
        { title: "Second", url: "https://example.com/b", content: "" },
      ],
      meta: { tookMs: 12 },
    });
  };
  const events = [];
  const provider = new SrezaiSearchProvider(() => options({ fetchImpl, observe: (event) => events.push(event) }));
  const result = await provider.search({ query: " hello ", maxResults: 2 });

  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "https://srezai.test/api/v1/search");
  assert.deepEqual(seen[0].body, { query: "hello", num: 2 });
  assert.equal(result.truncated, false);
  assert.equal(result.sources.length, 2);
  assert.deepEqual(result.sources[0], {
    url: "https://example.com/a",
    title: "First result",
    snippet: "First page text",
    summary: "First   page text",
    publishedAt: "2026-12-18",
  });
  assert.deepEqual(result.sources[1], { url: "https://example.com/b", title: "Second" });
  assert.deepEqual(events, [{ operation: "search", results: 2, tookMs: 12 }]);
});

test("search uses searchCount when the seam does not pass maxResults", async () => {
  let body;
  const fetchImpl = async (_url, init) => {
    body = JSON.parse(init.body);
    return jsonResponse({ results: [] });
  };
  const provider = new SrezaiSearchProvider(() => options({ fetchImpl, searchCount: 5 }));
  await provider.search({ query: "q" });
  assert.equal(body.num, 5);
});

test("search without a key fails with WEB_PROVIDER_CREDENTIAL_MISSING and does not call the network", async () => {
  let called = false;
  const provider = new SrezaiSearchProvider(() =>
    options({
      apiKey: undefined,
      resolveApiKey: async () => undefined,
      apiKeyConfigured: async () => false,
      fetchImpl: async () => {
        called = true;
        return jsonResponse({});
      },
    }),
  );
  await assert.rejects(
    () => provider.search({ query: "q" }),
    (error) => error.code === "WEB_PROVIDER_CREDENTIAL_MISSING" && /SREZAI_API_KEY/.test(error.message),
  );
  assert.equal(called, false);
});

test("search maps an upstream failure to WEB_PROVIDER_ERROR and redacts the key", async () => {
  const provider = new SrezaiSearchProvider(() =>
    options({
      fetchImpl: async () => jsonResponse({ detail: `invalid key ${KEY}` }, 401),
      retry: undefined,
    }),
  );
  await assert.rejects(
    () => provider.search({ query: "q" }),
    (error) => {
      assert.equal(error.code, "WEB_PROVIDER_ERROR");
      assert.match(error.message, /HTTP 401/);
      assert.doesNotMatch(error.message, new RegExp(KEY));
      assert.match(error.message, /\[redacted\]/);
      return true;
    },
  );
});

test("search honors an already-aborted caller signal", async () => {
  const provider = new SrezaiSearchProvider(() => options());
  const controller = new AbortController();
  controller.abort("stop");
  await assert.rejects(
    () => provider.search({ query: "q" }, controller.signal),
    (error) => error.code === "WEB_ABORTED",
  );
});

test("fetch requests Markdown with a char cap and maps the result", async () => {
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { url, body: JSON.parse(init.body) };
    return jsonResponse({
      url: "https://example.com/final",
      title: "Example",
      markdown: "# Example\n\nHello.",
      truncated: false,
      meta: { tookMs: 7 },
    });
  };
  const events = [];
  const provider = new SrezaiFetchProvider(() =>
    options({ fetchImpl, fetchMaxChars: 20_000, observe: (event) => events.push(event) }),
  );
  const page = await provider.fetch({ url: "https://example.com" });

  assert.equal(seen.url, "https://srezai.test/api/v1/read");
  assert.deepEqual(seen.body, { url: "https://example.com", maxChars: 20_000 });
  assert.deepEqual(page, {
    url: "https://example.com/final",
    statusCode: 200,
    body: { kind: "text", content: "# Example\n\nHello." },
    truncated: false,
  });
  assert.deepEqual(events, [{ operation: "fetch", tookMs: 7 }]);
});

test("fetch reports truncation when the API says the page continues", async () => {
  const provider = new SrezaiFetchProvider(() =>
    options({
      fetchImpl: async () => jsonResponse({ url: "https://example.com", markdown: "x".repeat(1_200), truncated: true }),
      fetchMaxChars: 1_000,
    }),
  );
  const page = await provider.fetch({ url: "https://example.com" });
  assert.equal(page.truncated, true);
  assert.equal(page.body.content.length, 1_000);
  assert.equal(page.body.kind, "text");
});

test("fetch rejects a malformed URL before making a request", async () => {
  const provider = new SrezaiFetchProvider(() => options());
  await assert.rejects(
    () => provider.fetch({ url: "not-a-url" }),
    (error) => error.code === "WEB_INVALID_URL",
  );
});

test("fetch maps a srezai invalid_url rejection to WEB_INVALID_URL", async () => {
  const provider = new SrezaiFetchProvider(() =>
    options({
      fetchImpl: async () => jsonResponse({ code: "bad_request", error_type: "invalid_url", detail_en: "bad address" }, 400),
    }),
  );
  await assert.rejects(
    () => provider.fetch({ url: "https://example.com" }),
    (error) => error.code === "WEB_INVALID_URL" && /bad address/.test(error.message),
  );
});

test("fetch fails with WEB_PROVIDER_ERROR when no Markdown is returned", async () => {
  const provider = new SrezaiFetchProvider(() =>
    options({ fetchImpl: async () => jsonResponse({ url: "https://example.com", title: "x" }) }),
  );
  await assert.rejects(
    () => provider.fetch({ url: "https://example.com" }),
    (error) => error.code === "WEB_PROVIDER_ERROR" && /no page content/.test(error.message),
  );
});

test("mapSearchSources is pure when the response has no rows", () => {
  assert.deepEqual(mapSearchSources({}), []);
  assert.deepEqual(mapSearchSources(null), []);
});
