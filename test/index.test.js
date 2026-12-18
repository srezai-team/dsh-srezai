import test from "node:test";
import assert from "node:assert/strict";
import {
  apply,
  resolveSrezaiApiKey,
  srezaiApiKeyConfigured,
  DEFAULT_API_KEY_ENV,
} from "../lib/index.js";

function fakeContext({ credentials, env = {}, loggerWarn, loggerInfo } = {}) {
  const registered = { search: [], fetch: [] };
  const warnings = [];
  const infos = [];
  const ctx = {
    fiber: {},
    web: {
      registerSearchProvider(provider) {
        registered.search.push(provider);
        return () => {};
      },
      registerFetchProvider(provider) {
        registered.fetch.push(provider);
        return () => {};
      },
    },
    get(name) {
      if (name === "credentials") return credentials;
      if (name === "launchEnvironment") {
        return {
          get(key) {
            return typeof env[key] === "string" ? { value: env[key] } : undefined;
          },
        };
      }
      return undefined;
    },
    inject(_names, _callback) {
      // The test has no settings service; the optional hook may stay pending.
    },
    logger: {
      info(...args) {
        infos.push(args.join(" "));
        loggerInfo?.(args);
      },
      warn(...args) {
        warnings.push(args.join(" "));
        loggerWarn?.(args);
      },
    },
  };
  return { ctx, registered, warnings, infos };
}

test("apply registers one search and one fetch provider under id srezai", async () => {
  const { ctx, registered } = fakeContext({ env: { SREZAI_API_KEY: "srz_live_test" } });
  apply(ctx, {});
  assert.equal(registered.search.length, 1);
  assert.equal(registered.fetch.length, 1);
  assert.equal(registered.search[0].id, "srezai");
  assert.equal(registered.fetch[0].id, "srezai");
  assert.equal(registered.search[0].available(), true);
  assert.equal(registered.fetch[0].available(), true);
  assert.equal(await registered.search[0].ready(), true);
  assert.equal(await registered.fetch[0].ready(), true);
});

test("apply registers an unavailable provider for a malformed base URL", () => {
  const { ctx, registered } = fakeContext({ env: { SREZAI_API_KEY: "srz_live_test" } });
  apply(ctx, { baseURL: "ftp://srezai.test" });
  assert.equal(registered.search[0].available(), false);
  assert.equal(registered.fetch[0].available(), false);
});

test("key resolution prefers the credentials store, then the launch environment", async () => {
  const store = {
    resolve: async (ref) => (ref === "SREZAI_API_KEY" ? { value: "store-key" } : undefined),
    describe: async () => ({ configured: true }),
  };
  const { ctx } = fakeContext({ credentials: store, env: { SREZAI_API_KEY: "env-key" } });
  assert.equal(await resolveSrezaiApiKey(ctx, DEFAULT_API_KEY_ENV), "store-key");
  assert.equal(await srezaiApiKeyConfigured(ctx, DEFAULT_API_KEY_ENV), true);

  const emptyStore = {
    resolve: async () => undefined,
    describe: async () => ({ configured: false }),
  };
  const second = fakeContext({ credentials: emptyStore, env: { SREZAI_API_KEY: "env-key" } });
  assert.equal(await resolveSrezaiApiKey(second.ctx, DEFAULT_API_KEY_ENV), "env-key");
  assert.equal(await srezaiApiKeyConfigured(second.ctx, DEFAULT_API_KEY_ENV), true);
});

test("a literal apiKey wins even when the credential store cannot be read", async () => {
  const throwingStore = {
    resolve: async () => {
      throw new Error("store unavailable");
    },
    describe: async () => {
      throw new Error("store unavailable");
    },
  };
  const { ctx, registered } = fakeContext({ credentials: throwingStore });
  apply(ctx, { apiKey: "literal-key" });
  assert.equal(await registered.search[0].ready(), true);
  assert.equal(await registered.fetch[0].ready(), true);
});

test("apply logs a warning when no key is configured anywhere", async () => {
  const { ctx, registered, warnings } = fakeContext();
  apply(ctx, {});
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(registered.search.length, 1);
  assert.equal(await registered.search[0].ready(), false);
  assert.ok(warnings.some((line) => /no srezai API key is configured/.test(line)));
});
