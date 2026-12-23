/*
 * DP-MASTER WP-31.S1. Decimal arithmetic for the controlled-expression engine, on BigInt
 * scaled by 10^9. Floating point is not used anywhere in the engine: 0.1 + 0.2 must be 0.3,
 * and the same inputs must produce the same digits on every machine and every run.
 */
export const SCALE_DIGITS = 9;
export const SCALE = 10n ** BigInt(SCALE_DIGITS);
/** Magnitudes beyond 10^18 are refused (OVERFLOW) rather than carried further. */
export const LIMIT = 10n ** 18n * SCALE;

const DECIMAL = /^-?\d{1,18}(\.\d{1,9})?$/;

export function parseFixed(text: string): bigint | null {
  if (!DECIMAL.test(text)) return null;
  const negative = text.startsWith('-');
  const body = negative ? text.slice(1) : text;
  const [whole, frac = ''] = body.split('.');
  const value =
    BigInt(whole) * SCALE + BigInt(frac.padEnd(SCALE_DIGITS, '0') || '0');
  return negative ? -value : value;
}

/** A finite JS number becomes fixed point through its 9-digit rendering, never through maths. */
export function fixedFromNumber(n: number): bigint | null {
  if (!Number.isFinite(n) || Math.abs(n) >= 1e18) return null;
  return parseFixed(n.toFixed(SCALE_DIGITS));
}

export function formatFixed(v: bigint): string {
  const negative = v < 0n;
  const abs = negative ? -v : v;
  const whole = abs / SCALE;
  const frac = (abs % SCALE)
    .toString()
    .padStart(SCALE_DIGITS, '0')
    .replace(/0+$/, '');
  return `${negative && (whole !== 0n || frac) ? '-' : ''}${whole}${frac ? `.${frac}` : ''}`;
}

/** Division rounding half away from zero, so the result never depends on sign. */
function divRound(n: bigint, d: bigint): bigint {
  const negative = n < 0n !== d < 0n;
  const an = n < 0n ? -n : n;
  const ad = d < 0n ? -d : d;
  const q = (an * 2n + ad) / (ad * 2n);
  return negative ? -q : q;
}

export const fxAdd = (a: bigint, b: bigint) => a + b;
export const fxSub = (a: bigint, b: bigint) => a - b;
export const fxMul = (a: bigint, b: bigint) => divRound(a * b, SCALE);
/** The caller has already refused a zero divisor. */
export const fxDiv = (a: bigint, b: bigint) => divRound(a * SCALE, b);
export const fxWithin = (v: bigint) => v <= LIMIT && v >= -LIMIT;
