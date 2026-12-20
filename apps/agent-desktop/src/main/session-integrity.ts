/*
 * Session integrity primitives for the agent (DP-MASTER WP-16.S3). Pure and
 * Electron-free so a test clock can drive them.
 *
 * Two defects motivate this file.
 *
 * 1. LOCAL EXPIRY WAS WALL-CLOCK ARITHMETIC. The session manager compared
 *    `Date.now()` against a stored `Date` for the idle limit, the absolute
 *    limit and the access-token expiry. Winding the machine clock forward
 *    signed the employee out (or, for the token, refreshed constantly); winding
 *    it back kept an expired session alive indefinitely. The SERVER is the
 *    arbiter of session lifetime (`absoluteExpiresAt` is carried through every
 *    refresh), so the client's job is only to notice a stale session promptly,
 *    never to decide one is over from a clock it cannot trust.
 *
 *    Elapsed time is therefore measured on a monotonic clock, and the access
 *    token's lifetime is taken as `exp - iat` (both server-stamped, so skew
 *    cancels) and counted down locally from the moment it arrived. When the
 *    wall clock and the monotonic clock disagree by more than a tolerance (a
 *    manual change, an NTP step, or a laptop that slept), the local limits are
 *    not trusted: the caller is told to VERIFY with the server instead.
 *
 * 2. ERRORS WERE CLASSIFIED BY SUBSTRING. `isAuthExpiredError` matched message
 *    text, and the API's revocation answer ("Session is no longer active.")
 *    matched none of it, so a revoked session kept heartbeating and filling the
 *    offline queue for hours. Classification is by HTTP status and the API's
 *    error code first; message text is a fallback only.
 */

export interface SessionClock {
  /** Wall-clock milliseconds (can jump). */
  wall(): number;
  /** Monotonic milliseconds (cannot jump backwards). */
  mono(): number;
}

export const systemClock: SessionClock = {
  wall: () => Date.now(),
  mono: () => Number(process.hrtime.bigint() / 1_000_000n),
};

/** Wall/monotonic disagreement beyond this is a clock discontinuity. */
export const CLOCK_DISCONTINUITY_TOLERANCE_MS = 2 * 60 * 1000;

export type LocalExpiryVerdict = "OK" | "EXPIRED" | "VERIFY_WITH_SERVER";

export class SessionIntegrity {
  private startedMono: number | null = null;
  private startedWall: number | null = null;
  private lastActivityMono: number | null = null;
  private tokenDeadlineMono: number | null = null;

  constructor(private readonly clock: SessionClock = systemClock) {}

  begin(): void {
    this.startedMono = this.clock.mono();
    this.startedWall = this.clock.wall();
    this.lastActivityMono = this.startedMono;
  }

  reset(): void {
    this.startedMono = null;
    this.startedWall = null;
    this.lastActivityMono = null;
    this.tokenDeadlineMono = null;
  }

  get active(): boolean {
    return this.startedMono !== null;
  }

  touch(): void {
    if (this.startedMono !== null) this.lastActivityMono = this.clock.mono();
  }

  /**
   * Counts the access token's life down from now. `lifetimeSeconds` is
   * `exp - iat` from the token itself, so a skewed local clock cannot shorten
   * or lengthen it.
   */
  setAccessTokenLifetime(lifetimeSeconds: number | null): void {
    this.tokenDeadlineMono =
      lifetimeSeconds !== null && lifetimeSeconds > 0
        ? this.clock.mono() + lifetimeSeconds * 1000
        : null;
  }

  /** True when the token is within `thresholdSeconds` of expiry. */
  accessTokenDueForRefresh(thresholdSeconds: number): boolean {
    if (this.tokenDeadlineMono === null || thresholdSeconds <= 0) return false;
    return this.tokenDeadlineMono - this.clock.mono() <= thresholdSeconds * 1000;
  }

  /** How far the wall clock has drifted from monotonic time since `begin()`. */
  clockDiscontinuityMs(): number {
    if (this.startedMono === null || this.startedWall === null) return 0;
    const wallElapsed = this.clock.wall() - this.startedWall;
    const monoElapsed = this.clock.mono() - this.startedMono;
    return Math.abs(wallElapsed - monoElapsed);
  }

  /**
   * Local idle/absolute policy. Never returns EXPIRED while the clocks
   * disagree: the server decides in that case.
   */
  evaluateLocalPolicy(limits: {
    absoluteSeconds: number;
    idleSeconds: number;
  }): LocalExpiryVerdict {
    if (this.startedMono === null || this.lastActivityMono === null) return "OK";
    if (this.clockDiscontinuityMs() > CLOCK_DISCONTINUITY_TOLERANCE_MS) {
      return "VERIFY_WITH_SERVER";
    }
    const now = this.clock.mono();
    if (limits.absoluteSeconds > 0 && now - this.startedMono >= limits.absoluteSeconds * 1000) {
      return "EXPIRED";
    }
    if (limits.idleSeconds > 0 && now - this.lastActivityMono >= limits.idleSeconds * 1000) {
      return "EXPIRED";
    }
    return "OK";
  }

  /**
   * Re-baselines the wall clock after the server has been consulted, so a
   * single clock step is reported once rather than on every later tick.
   */
  acknowledgeServerVerification(): void {
    if (this.startedMono === null) return;
    // Keep the monotonic origin (session age is real) and move the wall origin
    // so the disagreement reads as zero from here.
    const monoElapsed = this.clock.mono() - this.startedMono;
    this.startedWall = this.clock.wall() - monoElapsed;
  }
}

/** `exp - iat` in seconds from an access token, or null when unreadable. */
export function readAccessTokenLifetimeSeconds(token: string): number | null {
  try {
    const payload = token.split(".")[1];
    if (!payload) return null;
    const decoded = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    ) as { exp?: unknown; iat?: unknown };
    if (typeof decoded.exp !== "number" || typeof decoded.iat !== "number") {
      return null;
    }
    const lifetime = decoded.exp - decoded.iat;
    return lifetime > 0 ? lifetime : null;
  } catch {
    return null;
  }
}

export type ApiFailureKind =
  /** The access token is no longer accepted; a refresh may recover it. */
  | "ACCESS_EXPIRED"
  /** The server ended this session (revoked, expired, device removed). */
  | "SESSION_ENDED"
  /** The refresh token was refused: the saved credential is dead. */
  | "REFRESH_REJECTED"
  /** Nothing is known about the credential: network, timeout, 5xx, 429. */
  | "TRANSIENT"
  | "OTHER";

type ErrorLike = { status?: unknown; code?: unknown; message?: unknown };

const SESSION_ENDED_CODES = new Set([
  "SESSION_REVOKED",
  "SESSION_EXPIRED",
  "AGENT_SESSION_REVOKED",
  "AGENT_REFRESH_REUSED",
]);

export function classifyApiFailure(
  error: unknown,
  context: "request" | "refresh",
): ApiFailureKind {
  const e = (error && typeof error === "object" ? error : {}) as ErrorLike;
  const status = typeof e.status === "number" ? e.status : undefined;
  const code = typeof e.code === "string" ? e.code.toUpperCase() : "";
  const message = typeof e.message === "string" ? e.message.toLowerCase() : "";

  // No HTTP answer at all: offline, DNS, timeout. The credential is untouched.
  if (status === undefined) {
    return message.includes("authentication token is missing") ? "ACCESS_EXPIRED" : "TRANSIENT";
  }
  if (status >= 500 || status === 429 || status === 408) return "TRANSIENT";

  if (context === "refresh") {
    return status === 401 || status === 403 || status === 400
      ? "REFRESH_REJECTED"
      : "OTHER";
  }

  if (status === 401 || status === 403) {
    if (SESSION_ENDED_CODES.has(code)) return "SESSION_ENDED";
    if (
      message.includes("session is no longer active") ||
      message.includes("session has expired") ||
      message.includes("session expired")
    ) {
      return "SESSION_ENDED";
    }
    return status === 401 ? "ACCESS_EXPIRED" : "OTHER";
  }
  return "OTHER";
}
