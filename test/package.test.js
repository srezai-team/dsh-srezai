import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const patch = fs.readFileSync(path.join(root, "cordis.patch.yml"), "utf8");

test("package manifest declares the profile bundle and its web client half", () => {
  assert.equal(pkg.name, "dsh-srezai");
  assert.equal(pkg.dsh.bundle.patch, "./cordis.patch.yml");
  assert.equal(pkg.dsh.client.platform, "web");
  assert.ok(pkg.dsh.client.inject.includes("@deepseek-ai/dsh-client-ui-settings"));
  assert.equal(pkg.exports["."], "./lib/index.js");
  assert.equal(pkg.exports["./client"], "./lib/client.js");
  assert.ok(pkg.engines.dsh.startsWith(">=0.2.2-alpha.2"));
  assert.ok(pkg.engines.node.startsWith(">=24.9.0"));
  assert.equal(pkg.license, "MIT");
});

test("bundle patch inserts the row, pins both web operations and drops the old search provider", () => {
  assert.match(patch, /id: web-search-srezai/);
  assert.match(patch, /name: 'dsh-srezai'/);
  assert.match(patch, /apiKeyEnv: SREZAI_API_KEY/);
  assert.match(patch, /searchProvider: srezai/);
  assert.match(patch, /fetchProvider: srezai/);
  assert.match(patch, /id: web-search-deepseek\s+disabled: true/s);
});

test("every file needed at runtime exists and is published", () => {
  for (const file of ["lib/index.js", "lib/provider.js", "lib/api.js", "lib/sanitize.js", "lib/client.js", "README.md", "LICENSE"]) {
    assert.equal(fs.existsSync(path.join(root, file)), true, file);
  }
  for (const entry of pkg.files) assert.equal(fs.existsSync(path.join(root, entry)), true, entry);
});
