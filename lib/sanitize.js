/**
 * Text hygiene for data that leaves the provider toward the model.
 * The host treats retrieved web content as untrusted, but control characters,
 * bidi overrides and leaked credentials should not reach it at all.
 */

/** Collapse runs of whitespace and trim; returns "" for non-strings. */
export function collapseWhitespace(value) {
  return typeof value === "string" ? value.replace(/\s+/gu, " ").trim() : "";
}

/** Cut a string to at most maxChars, appending an ellipsis when shortened. */
export function truncateChars(value, maxChars) {
  if (typeof value !== "string") return "";
  const limit = Math.max(0, Math.trunc(maxChars));
  if (value.length <= limit) return value;
  if (limit <= 3) return value.slice(0, limit);
  return `${value.slice(0, limit - 3)}...`;
}

/**
 * Remove terminal control characters and bidi overrides while keeping line
 * feeds and tabs. A NUL or an ESC left in model context is never useful.
 */
export function sanitizeText(value) {
  return typeof value === "string"
    ? value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/gu, "")
    : "";
}

/**
 * Make an error message safe to put in front of a user or a model: redact the
 * known key and the generic srezai token shape, strip control characters and
 * cap the length.
 */
export function sanitizeErrorMessage(error, secret) {
  let text = error instanceof Error ? error.message : String(error ?? "unknown error");
  if (typeof secret === "string" && secret.length > 0) {
    text = text.split(secret).join("[redacted]");
  }
  text = text.replace(/srz_live_[A-Za-z0-9_-]+/gu, "[redacted]");
  return truncateChars(collapseWhitespace(sanitizeText(text)), 500);
}
