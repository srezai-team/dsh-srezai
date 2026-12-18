/**
 * Register srezai as a provider for both halves of the DeepSeek Harness web
 * capability seam (`ctx.web`): `web_search` calls /api/v1/search and
 * `web_fetch` calls /api/v1/read.
 *
 * The profile bundle patch wires this row in automatically and pins both
 * operations to the provider id `srezai`, so the model keeps using the standard
 * `web_search` and `web_fetch` tools. The package registers no tools of its own.
 * @module dsh-srezai
 */
import { credentialRef } from "@deepseek-ai/dsh-credentials";
import { launchEnvironmentOf } from "@deepseek-ai/dsh-launch-environment";
import z from "@deepseek-ai/schemastery";
import { DEFAULT_BASE_URL, DEFAULT_TIMEOUT_MS } from "./api.js";
import { SrezaiFetchProvider, SrezaiSearchProvider } from "./provider.js";

/** Cordis plugin name used by loader diagnostics. */
export const name = "web-search-srezai";
/** Only the web seam is required; the settings hook below is optional. */
export const inject = ["web"];

export const DEFAULT_API_KEY_ENV = "SREZAI_API_KEY";

/**
 * Plugin configuration. `apiKey` is a write-only literal for deployments that
 * cannot use a credential store; the default path is the DSH credentials store
 * under the `apiKeyEnv` reference or the launch environment.
 */
export const Config = z.object({
  apiKey: z.string().role("secret"),
  apiKeyEnv: z.string().role("credential-ref").default(DEFAULT_API_KEY_ENV),
  baseURL: z.string().default(DEFAULT_BASE_URL),
  timeoutMs: z.number().step(1).min(1_000).default(DEFAULT_TIMEOUT_MS),
  searchCount: z.number().step(1).min(1).max(20).default(8),
  fetchMaxChars: z.number().step(1).min(1_000).max(500_000).default(20_000),
});

/**
 * Resolve the key for one operation: a literal config key wins, otherwise the
 * DSH credentials store, otherwise the launch environment. A mounted store is
 * consulted first, but an absent entry does not hide an exported key.
 */
export async function resolveSrezaiApiKey(ctx, apiKeyEnv) {
  const credentials = ctx.get("credentials");
  if (credentials !== undefined) {
    const stored = await credentials.resolve(apiKeyEnv);
    if (stored !== undefined && stored.value.length > 0) return stored.value;
  }
  const ambient = launchEnvironmentOf(ctx).get(apiKeyEnv);
  return ambient !== undefined && ambient.value.length > 0 ? ambient.value : undefined;
}

/** Whether an operation would have a key, without reading its value or calling the network. */
export async function srezaiApiKeyConfigured(ctx, apiKeyEnv) {
  const credentials = ctx.get("credentials");
  if (credentials !== undefined) {
    const info = await credentials.describe(apiKeyEnv);
    if (info.configured === true) return true;
  }
  return (launchEnvironmentOf(ctx).get(apiKeyEnv)?.value.length ?? 0) > 0;
}

/** Coerce the config reference, warning rather than throwing on a bad value. */
function configRef(ctx, value) {
  const candidate = typeof value === "string" && value.trim() ? value.trim() : DEFAULT_API_KEY_ENV;
  try {
    return credentialRef(candidate);
  } catch (error) {
    ctx.logger?.warn?.(`dsh-srezai: invalid apiKeyEnv "${candidate}", falling back to ${DEFAULT_API_KEY_ENV}`);
    return credentialRef(DEFAULT_API_KEY_ENV);
  }
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ apiKey?: string, apiKeyEnv?: string, baseURL?: string, timeoutMs?: number, searchCount?: number, fetchMaxChars?: number }} config
 */
export function apply(ctx, config = {}) {
  const apiKeyEnv = configRef(ctx, config.apiKeyEnv);
  const literalApiKey = typeof config.apiKey === "string" && config.apiKey.trim() ? config.apiKey.trim() : undefined;
  const baseURL =
    typeof config.baseURL === "string" && config.baseURL.trim()
      ? config.baseURL.trim().replace(/\/+$/u, "")
      : DEFAULT_BASE_URL;
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const searchCount = config.searchCount ?? 8;
  const fetchMaxChars = config.fetchMaxChars ?? 20_000;

  const providerOptions = (overrides = {}) => ({
    ...(literalApiKey === undefined ? {} : { apiKey: literalApiKey }),
    resolveApiKey: () => resolveSrezaiApiKey(ctx, apiKeyEnv),
    apiKeyConfigured: () => srezaiApiKeyConfigured(ctx, apiKeyEnv),
    apiKeyEnv,
    baseURL,
    timeoutMs,
    searchCount,
    fetchMaxChars,
    observe: (event) => {
      if (ctx.logger === undefined || typeof ctx.logger.info !== "function") return;
      const parts = [`dsh-srezai: ${event.operation}`];
      if (event.results !== undefined) parts.push(`results=${event.results}`);
      if (event.tookMs !== undefined) parts.push(`took=${event.tookMs}ms`);
      ctx.logger.info(parts.join(" "));
    },
    ...overrides,
  });

  const search = new SrezaiSearchProvider(() => providerOptions());
  const fetchProvider = new SrezaiFetchProvider(() => providerOptions());

  ctx.web.registerSearchProvider({
    id: search.id,
    ...(search.title === undefined ? {} : { title: search.title }),
    available: () => search.available(),
    ready: () => search.ready(),
    search: (request, signal) => search.search(request, signal),
  });
  ctx.web.registerFetchProvider({
    id: fetchProvider.id,
    ...(fetchProvider.title === undefined ? {} : { title: fetchProvider.title }),
    available: () => fetchProvider.available(),
    ready: () => fetchProvider.ready(),
    fetch: (request, signal) => fetchProvider.fetch(request, signal),
  });

  // This package ships its own row page (`plugins.row.config`), so it opts out
  // of a host-generated schema page. The provider still works without Settings.
  ctx.inject(["settings"], (child) => {
    child.effect(() => child.settings.configure({ auto: false }, ctx.fiber));
  });

  // The starting host's loudest surface is its log: say once that a key is
  // still missing. The probe never blocks loading and never throws.
  void (async () => {
    try {
      if (literalApiKey !== undefined) return;
      if (await srezaiApiKeyConfigured(ctx, apiKeyEnv)) return;
      ctx.logger?.warn?.(
        `dsh-srezai: no srezai API key is configured yet — web search and fetch will fail until one is provided. `
          + `Open Settings → Plugins → dsh-srezai → Configure, set ${apiKeyEnv} in the credentials store, `
          + `or export it in the launching environment. See the dsh-srezai README.`,
      );
    } catch {
      // Probe only; real calls surface credential failures with full detail.
    }
  })();
}
