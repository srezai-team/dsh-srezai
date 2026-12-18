/**
 * srezai-backed WebSearchProvider and WebFetchProvider for the DeepSeek
 * Harness web capability seam (ctx.web).
 *
 * Search maps srezai results to citeable sources (no provider-generated answer
 * is passed through as trusted content). Fetch maps the clean Markdown returned
 * by /api/v1/read to the seam's text body. Every operation snapshots the
 * current settings, honors the caller's AbortSignal, and turns failures into
 * WebError with a stable code.
 */

import { WebError } from "@deepseek-ai/dsh-web";
import { callSrezaiApi, MAX_SEARCH_RESULTS, SrezaiApiError } from "./api.js";
import { collapseWhitespace, sanitizeErrorMessage, sanitizeText, truncateChars } from "./sanitize.js";

/** The provider id selected by cordis.patch.yml for both search and fetch. */
export const SREZAI_PROVIDER_ID = "srezai";
export const SEARCH_PATH = "/api/v1/search";
export const READ_PATH = "/api/v1/read";

/** Short display excerpt on one source line. */
const SNIPPET_MAX_CHARS = 320;
/** Model-facing summary; dsh-tool-web applies its own, usually smaller, cap. */
const SUMMARY_MAX_CHARS = 4_096;
/** Keep malformed config from reaching the network. */
const MIN_TIMEOUT_MS = 1_000;
const MIN_FETCH_CHARS = 1_000;
const MAX_FETCH_CHARS = 500_000;

function clampInteger(value, min, max) {
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

/** True when the URL is an absolute http(s) URL. */
function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

/** Base URL plus timeout/count/fetch limits must be usable before anything runs. */
function configUsable(options) {
  if (options === undefined || options === null) return false;
  if (typeof options.baseURL !== "string" || !isHttpUrl(options.baseURL)) return false;
  if (!Number.isInteger(options.timeoutMs) || options.timeoutMs < MIN_TIMEOUT_MS) return false;
  if (!Number.isInteger(options.searchCount) || options.searchCount < 1 || options.searchCount > MAX_SEARCH_RESULTS) return false;
  if (
    !Number.isInteger(options.fetchMaxChars) ||
    options.fetchMaxChars < MIN_FETCH_CHARS ||
    options.fetchMaxChars > MAX_FETCH_CHARS
  ) {
    return false;
  }
  return true;
}

/** Throw the seam's cancellation error when the caller already aborted. */
function throwIfAborted(signal) {
  if (signal?.aborted === true) {
    throw new WebError("srezai request aborted", "WEB_ABORTED", { cause: signal.reason });
  }
}

/**
 * Resolve the API key for one operation: a literal config key wins, otherwise
 * the credentials service, otherwise the launch environment. The environment
 * fallback works even when a store is mounted but holds no entry, which makes
 * `SREZAI_API_KEY=...` a valid setup for the common web profile.
 */
async function resolveKey(options, signal) {
  if (typeof options.apiKey === "string" && options.apiKey.trim().length > 0) return options.apiKey.trim();
  let resolved;
  try {
    resolved = await options.resolveApiKey?.();
  } catch (error) {
    throwIfAborted(signal);
    throw new WebError(`srezai credential resolution failed: ${sanitizeErrorMessage(error)}`, "WEB_PROVIDER_ERROR", {
      cause: error,
    });
  }
  throwIfAborted(signal);
  if (typeof resolved === "string" && resolved.length > 0) return resolved;
  const ref = options.apiKeyEnv ?? "SREZAI_API_KEY";
  throw new WebError(
    `srezai has no API key for "${ref}". Open Settings → Plugins → dsh-srezai → Configure and save a key, `
      + `or provide ${ref} in the credentials store or the launching environment. See the dsh-srezai README.`,
    "WEB_PROVIDER_CREDENTIAL_MISSING",
  );
}

/** Whether an operation would have a key, without reading its value or touching the network. */
async function hasKey(options) {
  if (typeof options.apiKey === "string" && options.apiKey.trim().length > 0) return true;
  try {
    if (options.apiKeyConfigured !== undefined) return await options.apiKeyConfigured();
    return (await options.resolveApiKey?.()) !== undefined;
  } catch {
    return false;
  }
}

/** Convert any transport error into the seam's WebError taxonomy without leaking the key. */
function operationError(action, error, options, signal) {
  if (signal?.aborted === true) {
    return new WebError("srezai request aborted", "WEB_ABORTED", { cause: signal.reason });
  }
  if (error instanceof SrezaiApiError) {
    if (error.kind === "timeout") {
      return new WebError(`srezai ${action} timed out after ${options.timeoutMs} ms`, "WEB_PROVIDER_ERROR", { cause: error });
    }
    if (error.kind === "aborted") {
      return new WebError("srezai request aborted", "WEB_ABORTED", { cause: error.cause ?? error });
    }
  }
  return new WebError(`srezai ${action} failed: ${sanitizeErrorMessage(error, options.apiKey)}`, "WEB_PROVIDER_ERROR", {
    cause: error,
  });
}

/** Map srezai search rows to the seam's source shape. */
export function mapSearchSources(response) {
  const rows = Array.isArray(response?.results) ? response.results : [];
  const seen = new Set();
  const sources = [];
  for (const row of rows) {
    if (row === null || typeof row !== "object") continue;
    const rawUrl = typeof row.url === "string" ? row.url.trim() : "";
    if (!isHttpUrl(rawUrl)) continue;
    const url = new URL(rawUrl).toString();
    if (seen.has(url)) continue;
    seen.add(url);

    const title = collapseWhitespace(sanitizeText(typeof row.title === "string" ? row.title : ""));
    const body = sanitizeText(
      typeof row.content === "string" && row.content
        ? row.content
        : typeof row.excerpt === "string"
          ? row.excerpt
          : "",
    );
    const snippet = truncateChars(collapseWhitespace(body), SNIPPET_MAX_CHARS);
    const summary = truncateChars(body.trim(), SUMMARY_MAX_CHARS);
    const publishedAt = typeof row.publishedDate === "string" && row.publishedDate.trim() ? row.publishedDate.trim() : undefined;

    sources.push({
      url,
      ...(title && title !== url ? { title } : {}),
      ...(snippet ? { snippet } : {}),
      ...(summary ? { summary } : {}),
      ...(publishedAt ? { publishedAt } : {}),
    });
  }
  return sources;
}

export class SrezaiSearchProvider {
  /** @param {() => import("./provider.js").SrezaiProviderOptions} resolveOptions */
  constructor(resolveOptions) {
    this.id = SREZAI_PROVIDER_ID;
    this.title = "срезAI";
    this.resolveOptions = resolveOptions;
  }

  available() {
    return configUsable(this.resolveOptions());
  }

  async ready() {
    return hasKey(this.resolveOptions());
  }

  async search(request, signal) {
    throwIfAborted(signal);
    const options = this.resolveOptions();
    const query = typeof request?.query === "string" ? request.query.trim() : "";
    if (!query) throw new WebError("srezai search query is empty", "WEB_PROVIDER_ERROR");

    const apiKey = await resolveKey(options, signal);
    const requested = request?.maxResults === undefined ? options.searchCount : Number(request.maxResults);
    const num = clampInteger(Number.isFinite(requested) ? requested : options.searchCount, 1, MAX_SEARCH_RESULTS);

    let response;
    try {
      response = await callSrezaiApi({
        baseURL: options.baseURL,
        apiKey,
        path: SEARCH_PATH,
        body: { query, num },
        signal,
        timeoutMs: options.timeoutMs,
        fetchImpl: options.fetchImpl,
      });
    } catch (error) {
      throw operationError("search", error, options, signal);
    }

    const sources = mapSearchSources(response);
    options.observe?.({
      operation: "search",
      results: sources.length,
      tookMs: typeof response?.meta?.tookMs === "number" ? response.meta.tookMs : undefined,
    });
    return { sources, truncated: false };
  }
}

export class SrezaiFetchProvider {
  /** @param {() => import("./provider.js").SrezaiProviderOptions} resolveOptions */
  constructor(resolveOptions) {
    this.id = SREZAI_PROVIDER_ID;
    this.title = "срезAI";
    this.resolveOptions = resolveOptions;
  }

  available() {
    return configUsable(this.resolveOptions());
  }

  async ready() {
    return hasKey(this.resolveOptions());
  }

  async fetch(request, signal) {
    throwIfAborted(signal);
    const options = this.resolveOptions();
    const requestedUrl = typeof request?.url === "string" ? request.url.trim() : "";
    if (!isHttpUrl(requestedUrl)) {
      throw new WebError("srezai fetch requires an absolute http(s) URL", "WEB_INVALID_URL");
    }
    const apiKey = await resolveKey(options, signal);

    let response;
    try {
      response = await callSrezaiApi({
        baseURL: options.baseURL,
        apiKey,
        path: READ_PATH,
        body: { url: requestedUrl, maxChars: options.fetchMaxChars },
        signal,
        timeoutMs: options.timeoutMs,
        fetchImpl: options.fetchImpl,
      });
    } catch (error) {
      if (
        error instanceof SrezaiApiError &&
        (error.status === 400 || error.code === "invalid_url")
      ) {
        throw new WebError(`srezai could not read the URL: ${sanitizeErrorMessage(error, apiKey)}`, "WEB_INVALID_URL", {
          cause: error,
        });
      }
      throw operationError("fetch", error, options, signal);
    }

    if (typeof response?.markdown !== "string") {
      throw new WebError("srezai returned no page content", "WEB_PROVIDER_ERROR");
    }

    let content = sanitizeText(response.markdown);
    let truncated = response.truncated === true || response.meta?.hasMore === true;
    if (content.length > options.fetchMaxChars) {
      content = content.slice(0, options.fetchMaxChars);
      truncated = true;
    }
    const finalUrl = typeof response.url === "string" && response.url.trim() ? response.url.trim() : requestedUrl;

    options.observe?.({
      operation: "fetch",
      tookMs: typeof response?.meta?.tookMs === "number" ? response.meta.tookMs : undefined,
    });
    return {
      url: finalUrl,
      statusCode: 200,
      body: { kind: "text", content },
      truncated,
    };
  }
}

/**
 * @typedef {object} SrezaiProviderOptions
 * @property {string} [apiKey] literal key from configuration
 * @property {() => Promise<string | undefined>} [resolveApiKey]
 * @property {() => Promise<boolean>} [apiKeyConfigured]
 * @property {string} [apiKeyEnv]
 * @property {string} baseURL
 * @property {number} timeoutMs
 * @property {number} searchCount
 * @property {number} fetchMaxChars
 * @property {typeof fetch} [fetchImpl]
 * @property {(event: { operation: "search" | "fetch", results?: number, tookMs?: number }) => void} [observe]
 */
