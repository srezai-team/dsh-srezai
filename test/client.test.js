import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const here = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(here, "..", "lib", "client.js"), "utf8");

function loadClient() {
  const module = { exports: {} };
  const context = {
    module,
    require: (specifier) => {
      if (specifier === "react") return React;
      throw new Error(`unexpected require: ${specifier}`);
    },
    console,
    URL,
    setTimeout,
    clearTimeout,
    Promise,
    DOMException,
    AbortController,
    AbortSignal,
  };
  vm.runInNewContext(source, context, { filename: "lib/client.js" });
  return module.exports;
}

function fakeClientContext() {
  let dicts;
  let registration;
  const credentials = {
    describe: async () => ({ ok: true, value: { SREZAI_API_KEY: { configured: true, writable: true } } }),
    set: async () => ({ ok: true }),
  };
  const locale = {
    register(namespace, dictionaries) {
      dicts = dictionaries;
      return () => {};
    },
    bind(namespace) {
      return (key) => {
        const table = dicts?.en ?? {};
        return table[key] ?? key;
      };
    },
  };
  const ctx = {
    get(name) {
      if (name === "locale") return locale;
      if (name === "remote") return { credentials };
      return undefined;
    },
    effect(callback) {
      return callback();
    },
    slots: {
      inject(name, callback) {
        assert.equal(name, "plugins.row.config");
        return callback();
      },
      register(options, component) {
        registration = { options, component };
        return () => {};
      },
    },
  };
  return { ctx, get dicts() { return dicts; }, get registration() { return registration; } };
}

test("client apply registers the row configuration page with all dictionaries", () => {
  const client = loadClient();
  assert.equal(client.ROW_CONFIG_KEY, "dsh-srezai#web-search-srezai");
  assert.deepEqual([...client.inject], ["slots", "locale", "remote", "remote.credentials"]);

  const fake = fakeClientContext();
  client.apply(fake.ctx);
  assert.equal(fake.registration.options.name, "plugins.row.config");
  assert.equal(fake.registration.options.key, "dsh-srezai#web-search-srezai");
  assert.equal(fake.registration.options.locale, "dsh-srezai");
  assert.ok(fake.dicts.en && fake.dicts.ru && fake.dicts.zh);
  assert.deepEqual(Object.keys(fake.dicts.en).sort(), Object.keys(fake.dicts.zh).sort());
  assert.deepEqual(Object.keys(fake.dicts.en).sort(), Object.keys(fake.dicts.ru).sort());
  assert.match(fake.dicts.en.summary, /srezai web search/);
});

test("row configuration renders its summary view", () => {
  const client = loadClient();
  const fake = fakeClientContext();
  client.apply(fake.ctx);
  const html = renderToStaticMarkup(React.createElement(fake.registration.component, { view: "summary" }));
  assert.match(html, /srezai web search and page fetch/);
});

test("row configuration renders the key form in page view", () => {
  const client = loadClient();
  const fake = fakeClientContext();
  client.apply(fake.ctx);
  const html = renderToStaticMarkup(React.createElement(fake.registration.component, { view: "page" }));
  assert.match(html, /data-dsh-srezai-page="page"/);
  assert.match(html, /srezai API key/);
  assert.match(html, /type="password"/);
  assert.match(html, /SREZAI_API_KEY/);
  assert.match(html, /Save key/);
});

test("client apply is a no-op without the credentials remote", () => {
  const client = loadClient();
  let registered = false;
  const ctx = {
    get(name) {
      if (name === "locale") return { register() {}, bind() { return (key) => key; } };
      if (name === "remote") return {};
      return undefined;
    },
    effect(callback) {
      return callback();
    },
    slots: {
      inject() {
        registered = true;
        return () => {};
      },
      register() {
        registered = true;
        return () => {};
      },
    },
  };
  assert.doesNotThrow(() => client.apply(ctx));
  assert.equal(registered, false);
});
