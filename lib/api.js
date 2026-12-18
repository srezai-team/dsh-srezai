/**
 * Credential-safe JSON client for the public srezai REST API.
 *
 * The provider uses two operations only:
 *   POST {baseURL}/api/v1/search  { query, num }
 *   POST {baseURL}/api/v1/read    { url, maxChars }
 *
 * The client adds a bounded retry, forwards the caller's AbortSignal, applies
 * its own deadline, and turns every failure into a SrezaiApiError with a
 * machine-routable kind. It never puts the API key into an error message.
 */

export const DEFAULT_BASE_URL = "https://srezai.ru";
export const DEFAULT_TIMEOUT_MS = 60_000;
/** The largest result count this provider asks srezai for. */
export const MAX_SEARCH_RESULTS = 20;
/** Attribution header sent with each request. Keep in sync with package.json. */
export const USER_AGENT = "dsh-srezai/0.1.0";

const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);
const DEFAULT_RETRY = { maxRetries: 2, baseDelayMs: 500, maxDelayMs: 4_000 };

/** An error raised by the transport or by the srezai API itself. */
export class SrezaiApiError extends Error {
  /**
   * @param {string} message - safe, credential-free description
   * @param {{ status?: number, code?: string, kind?: "aborted" | "timeout" | "network" | "http" | "parse", cause?: unknown }} [options]
   */
  constructor(message, options = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "SrezaiApiError";
    this.status = options.status;
    this.code = options.code;
    this.kind = options.kind ?? "http";
  }
}

/** True when an error came from an AbortSignal rather than the network. */
function isAbortLike(error) {
  return error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");
}

/** Wait for ms while still honoring cancellation and the operation deadline. */
function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error("aborted"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason ?? new Error("aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Build the absolute URL and reject non-HTTP(S) bases. */
export function apiUrl(baseURL, path) {
  const base = typeof baseURL === "string" && baseURL.trim() ? baseURL.trim().replace(/\/+$/u, "") : DEFAULT_BASE_URL;
  let url;
  try {
    url = new URL(`${base}${path}`);
  } catch {
    throw new SrezaiApiError(`invalid srezai base URL: ${base}`, { kind: "network" });
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new SrezaiApiError("srezai base URL must use http or https", { kind: "network" });
  }
  return url.toString();
}

/** Pull a useful message out of a JSON or plain-text error body. */
function describeErrorBody(body, text, status) {
  const parsed = body !== null && typeof body === "object" ? body : undefined;
  const detail =
    (typeof parsed?.detail_en === "string" && parsed.detail_en) ||
    (typeof parsed?.detail === "string" && parsed.detail) ||
    (typeof parsed?.message === "string" && parsed.message) ||
    (typeof parsed?.error === "string" && parsed.error) ||
    (typeof text === "string" && text.trim()) ||
    "empty response body";
  return `srezai API returned HTTP ${status}: ${detail}`;
}

/**
 * Send one POST to srezai with retries for transient statuses.
 *
 * @param {object} options
 * @param {string} options.baseURL
 * @param {string} options.apiKey
 * @param {string} options.path
 * @param {object} options.body
 * @param {AbortSignal} [options.signal]
 * @param {number} [options.timeoutMs]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {{ maxRetries?: number, baseDelayMs?: number, maxDelayMs?: number }} [options.retry]
 * @returns {Promise<any>} parsed JSON body
 */
export async function callSrezaiApi({
  baseURL,
  apiKey,
  path,
  body,
  signal,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = fetch,
  retry = {},
}) {
  const url = apiUrl(baseURL, path);
  const { maxRetries, baseDelayMs, maxDelayMs } = { ...DEFAULT_RETRY, ...retry };
  const deadline = AbortSignal.timeout(Math.max(1, Math.trunc(timeoutMs)));
  const requestSignal = signal === undefined ? deadline : AbortSignal.any([signal, deadline]);

  /** Throw the operation's own error for caller cancellation or our deadline. */
  const operationError = () => {
    if (signal?.aborted === true) {
      return new SrezaiApiError("srezai request aborted by the caller", { kind: "aborted", cause: signal.reason });
    }
    if (deadline.aborted) {
      return new SrezaiApiError(`srezai request timed out after ${timeoutMs} ms`, { kind: "timeout" });
    }
    return undefined;
  };

  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    let response;
    let text;
    try {
      response = await fetchImpl(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          Accept: "application/json",
          "User-Agent": USER_AGENT,
        },
        body: JSON.stringify(body),
        signal: requestSignal,
      });
      text = await response.text();
    } catch (error) {
      const aborted = operationError();
      if (aborted !== undefined) throw aborted;
      if (attempt < maxRetries && isAbortLike(error) === false) {
        lastError = new SrezaiApiError(`srezai request failed: ${error instanceof Error ? error.message : String(error)}`, {
          kind: "network",
          cause: error,
        });
        try {
          await sleep(Math.min(maxDelayMs, baseDelayMs * 2 ** attempt), requestSignal);
          continue;
        } catch {
          const afterSleep = operationError();
          if (afterSleep !== undefined) throw afterSleep;
          throw lastError;
        }
      }
      const abortedAfter = operationError();
      if (abortedAfter !== undefined) throw abortedAfter;
      throw new SrezaiApiError(`srezai request failed: ${error instanceof Error ? error.message : String(error)}`, {
        kind: "network",
        cause: error,
      });
    }

    let parsed;
    let parseFailed = false;
    try {
      parsed = text.length > 0 ? JSON.parse(text) : undefined;
    } catch {
      parseFailed = true;
    }

    if (!response.ok) {
      const error = new SrezaiApiError(describeErrorBody(parsed, text, response.status), {
        status: response.status,
        code:
          (typeof parsed?.error_type === "string" && parsed.error_type) ||
          (typeof parsed?.code === "string" && parsed.code) ||
          undefined,
        kind: "http",
      });
      if (RETRYABLE_STATUSES.has(response.status) && attempt < maxRetries) {
        lastError = error;
        try {
          await sleep(Math.min(maxDelayMs, baseDelayMs * 2 ** attempt), requestSignal);
          continue;
        } catch {
          const afterSleep = operationError();
          if (afterSleep !== undefined) throw afterSleep;
          throw error;
        }
      }
      throw error;
    }

    if (parseFailed || parsed === undefined || parsed === null || typeof parsed !== "object") {
      const error = new SrezaiApiError("srezai API returned a non-JSON response", { kind: "parse", status: response.status });
      if (attempt < maxRetries) {
        lastError = error;
        try {
          await sleep(Math.min(maxDelayMs, baseDelayMs * 2 ** attempt), requestSignal);
          continue;
        } catch {
          const afterSleep = operationError();
          if (afterSleep !== undefined) throw afterSleep;
          throw error;
        }
      }
      throw error;
    }

    return parsed;
  }

  throw lastError ?? new SrezaiApiError("srezai request failed", { kind: "network" });
}
