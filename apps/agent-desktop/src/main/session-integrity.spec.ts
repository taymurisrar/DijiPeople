import {
  CLOCK_DISCONTINUITY_TOLERANCE_MS,
  SessionIntegrity,
  classifyApiFailure,
  readAccessTokenLifetimeSeconds,
  type SessionClock,
} from "./session-integrity";

class FakeClock implements SessionClock {
  constructor(public wallMs = 1_700_000_000_000, public monoMs = 1_000) {}
  wall() {
    return this.wallMs;
  }
  mono() {
    return this.monoMs;
  }
  /** Real time passing: both clocks move together. */
  tick(ms: number) {
    this.wallMs += ms;
    this.monoMs += ms;
  }
  /** The user (or NTP) moves the wall clock; real time does not pass. */
  stepWall(ms: number) {
    this.wallMs += ms;
  }
}

function jwt(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "HS256" })}.${b64(payload)}.sig`;
}

describe("SessionIntegrity (WP-16.S3 session integrity on clock skew)", () => {
  const limits = { absoluteSeconds: 3600, idleSeconds: 600 };

  it("expires on real elapsed time", () => {
    const clock = new FakeClock();
    const s = new SessionIntegrity(clock);
    s.begin();
    clock.tick(599_000);
    expect(s.evaluateLocalPolicy(limits)).toBe("OK");
    clock.tick(2_000);
    expect(s.evaluateLocalPolicy(limits)).toBe("EXPIRED");
  });

  it("a wall clock wound FORWARD does not end the session; it asks the server", () => {
    const clock = new FakeClock();
    const s = new SessionIntegrity(clock);
    s.begin();
    clock.stepWall(10 * 3600_000);
    expect(s.clockDiscontinuityMs()).toBeGreaterThan(CLOCK_DISCONTINUITY_TOLERANCE_MS);
    expect(s.evaluateLocalPolicy(limits)).toBe("VERIFY_WITH_SERVER");
  });

  it("a wall clock wound BACK cannot keep an expired session alive", () => {
    const clock = new FakeClock();
    const s = new SessionIntegrity(clock);
    s.begin();
    clock.tick(4000_000); // really past the absolute limit
    clock.stepWall(-4000_000); // attacker rewinds the wall clock
    // Not trusted locally -> must be verified by the server, which enforces absoluteExpiresAt.
    expect(s.evaluateLocalPolicy(limits)).toBe("VERIFY_WITH_SERVER");
  });

  it("acknowledging a server verification stops repeated discontinuity reports", () => {
    const clock = new FakeClock();
    const s = new SessionIntegrity(clock);
    s.begin();
    clock.stepWall(3600_000);
    expect(s.evaluateLocalPolicy(limits)).toBe("VERIFY_WITH_SERVER");
    s.acknowledgeServerVerification();
    expect(s.evaluateLocalPolicy(limits)).toBe("OK");
  });

  it("activity resets the idle timer but not the absolute one", () => {
    const clock = new FakeClock();
    const s = new SessionIntegrity(clock);
    s.begin();
    clock.tick(500_000);
    s.touch();
    clock.tick(500_000);
    expect(s.evaluateLocalPolicy(limits)).toBe("OK");
    clock.tick(3_000_000);
    s.touch();
    expect(s.evaluateLocalPolicy(limits)).toBe("EXPIRED");
  });

  it("restart: a new instance starts a fresh local session and never inherits expiry", () => {
    const clock = new FakeClock();
    const first = new SessionIntegrity(clock);
    first.begin();
    clock.tick(5_000_000);
    expect(first.evaluateLocalPolicy(limits)).toBe("EXPIRED");
    const restarted = new SessionIntegrity(clock);
    expect(restarted.evaluateLocalPolicy(limits)).toBe("OK"); // not begun
    restarted.begin();
    expect(restarted.evaluateLocalPolicy(limits)).toBe("OK");
  });

  it("token refresh is due by monotonic countdown from exp-iat, immune to wall skew", () => {
    const clock = new FakeClock();
    const s = new SessionIntegrity(clock);
    s.begin();
    s.setAccessTokenLifetime(900);
    expect(s.accessTokenDueForRefresh(120)).toBe(false);
    clock.stepWall(-86_400_000); // wall clock garbage must not matter
    expect(s.accessTokenDueForRefresh(120)).toBe(false);
    clock.tick(790_000);
    expect(s.accessTokenDueForRefresh(120)).toBe(true);
  });

  it("reads lifetime as exp - iat and rejects unreadable tokens", () => {
    expect(readAccessTokenLifetimeSeconds(jwt({ iat: 1000, exp: 1900 }))).toBe(900);
    expect(readAccessTokenLifetimeSeconds(jwt({ exp: 1900 }))).toBeNull();
    expect(readAccessTokenLifetimeSeconds("not-a-jwt")).toBeNull();
  });
});

describe("classifyApiFailure (revocation must not be missed by message text)", () => {
  const http = (status: number, code?: string, message = "x") =>
    Object.assign(new Error(message), { status, code });

  it("treats SESSION_REVOKED as a terminal session end, not a retryable expiry", () => {
    expect(classifyApiFailure(http(401, "SESSION_REVOKED", "Session is no longer active."), "request")).toBe("SESSION_ENDED");
  });

  it("recognises the revoked CODE even when the message says something generic", () => {
    expect(classifyApiFailure(http(401, "SESSION_REVOKED", "Unauthorized"), "request")).toBe("SESSION_ENDED");
  });

  it("recognises the revoked message even without a code", () => {
    expect(classifyApiFailure(http(401, undefined, "Session is no longer active."), "request")).toBe("SESSION_ENDED");
  });

  it("a plain 401 is an expired access token that a refresh may recover", () => {
    expect(classifyApiFailure(http(401, undefined, "Unauthorized"), "request")).toBe("ACCESS_EXPIRED");
  });

  it("offline, timeout and 5xx are transient and never imply revocation", () => {
    expect(classifyApiFailure(new Error("Unable to reach the DijiPeople server."), "refresh")).toBe("TRANSIENT");
    expect(classifyApiFailure(http(503), "refresh")).toBe("TRANSIENT");
    expect(classifyApiFailure(http(429), "request")).toBe("TRANSIENT");
  });

  it("a refused refresh is a dead credential", () => {
    expect(classifyApiFailure(http(401, undefined, "Refresh token is invalid."), "refresh")).toBe("REFRESH_REJECTED");
  });
});
