/*
 * Redaction for everything the agent writes to its on-disk log (DP-MASTER
 * WP-16.S3, "no tokens or content in logs").
 *
 * The previous logger redacted only top-level keys whose NAME looked secret.
 * That misses the two ways a credential actually reaches a log: nested inside
 * an object whose own key is innocent (`{ result: { tokens: ... } }` is caught,
 * `{ response: { data: "eyJ..." } }` is not), and as a value interpolated into
 * a free-text `reason` string. Both are closed here by also scanning every
 * string for JWT-shaped and bearer-shaped values, bounded in depth and length
 * so a hostile payload cannot make the logger the slow part of the agent.
 *
 * Pure, with no Electron dependency, so it is unit-tested directly.
 */

const SECRET_KEY = /token|password|secret|authorization|cookie|credential/i;
/** Window titles, clipboard text and screenshots are content, never log data. */
const CONTENT_KEY =
  /^(windowTitle|title|clipboard|clipboardText|content|screenshot|imageData|text|activeWindow|appPath|processPath)$/i;

const JWT_LIKE = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g;
const BEARER_LIKE = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;

const MAX_DEPTH = 4;
const MAX_STRING = 500;
const MAX_KEYS = 40;
const MAX_ARRAY = 20;

export const REDACTED = "[REDACTED]";

export function redactString(value: string): string {
  const scrubbed = value.replace(JWT_LIKE, REDACTED).replace(BEARER_LIKE, REDACTED);
  return scrubbed.length > MAX_STRING
    ? `${scrubbed.slice(0, MAX_STRING)}...`
    : scrubbed;
}

function redactValue(value: unknown, depth: number): unknown {
  if (typeof value === "string") return redactString(value);
  if (value === null || typeof value !== "object") return value;
  if (depth >= MAX_DEPTH) return "[TRUNCATED]";

  if (value instanceof Error) {
    return redactString(value.message);
  }

  if (Array.isArray(value)) {
    return value.slice(0, MAX_ARRAY).map((item) => redactValue(item, depth + 1));
  }

  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value as Record<string, unknown>).slice(
    0,
    MAX_KEYS,
  )) {
    if (SECRET_KEY.test(key) || CONTENT_KEY.test(key)) {
      out[key] = REDACTED;
    } else {
      out[key] = redactValue(inner, depth + 1);
    }
  }
  return out;
}

export function redactLogData(
  input?: Record<string, unknown>,
): Record<string, unknown> | undefined {
  if (!input) return undefined;
  return redactValue(input, 0) as Record<string, unknown>;
}
