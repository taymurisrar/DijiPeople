import { SessionManager } from "./session-manager";
import type { SessionClock } from "./session-integrity";

/*
 * WP-16.S3 acceptance, driven against the real SessionManager with fake
 * collaborators and a test clock:
 *   - a revoked session stops uploading within one heartbeat/refresh interval
 *   - a transient failure never deletes the saved credential
 *   - a wall-clock jump never ends a session by itself
 *   - nothing token-shaped reaches the logger
 */

class FakeClock implements SessionClock {
  wallMs = 1_700_000_000_000;
  monoMs = 5_000;
  wall() {
    return this.wallMs;
  }
  mono() {
    return this.monoMs;
  }
  tick(ms: number) {
    this.wallMs += ms;
    this.monoMs += ms;
  }
}

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const makeJwt = (kind: string, lifetime = 900) =>
  `${b64({ alg: "HS256" })}.${b64({ kind, iat: 1000, exp: 1000 + lifetime })}.${"s".repeat(16)}`;

const httpError = (status: number, message: string, code?: string) =>
  Object.assign(new Error(message), { status, code });

function loginResult(refreshToken = "refresh-1", access = makeJwt("a1")) {
  return {
    tenant: { id: "t1", name: "T", slug: "t" },
    user: { id: "u1", employeeId: "e1", email: "a@b.c", firstName: "A", lastName: "B", fullName: "A B" },
    device: { id: "dev1" },
    tokens: { accessToken: access, refreshToken, sessionId: "sess1" },
  };
}

function build() {
  const clock = new FakeClock();
  let storedToken: string | null = null;
  const logs: unknown[][] = [];
  const logger = {
    info: (...a: unknown[]) => void logs.push(a),
    warn: (...a: unknown[]) => void logs.push(a),
    error: (...a: unknown[]) => void logs.push(a),
  };
  const api = {
    deviceInfo: { agentVersion: "1.0.0", deviceFingerprint: "f".repeat(16) },
    login: jest.fn(async () => loginResult()),
    refresh: jest.fn(async () => loginResult("refresh-2", makeJwt("a2"))),
    setAccessToken: jest.fn(),
    registerDevice: jest.fn(async () => ({ id: "dev1" })),
    startSession: jest.fn(async () => ({ id: "sess1" })),
    heartbeat: jest.fn(async (events: unknown[]) => ({ accepted: events.length })),
    getPendingLocationRequest: jest.fn(async () => null),
    endSession: jest.fn(async () => undefined),
    logout: jest.fn(async () => ({ ok: true })),
  };
  const store = {
    getRefreshToken: jest.fn(async () => storedToken),
    setRefreshToken: jest.fn(async (t: string) => void (storedToken = t)),
    clearRefreshToken: jest.fn(async () => void (storedToken = null)),
    peek: () => storedToken,
    seed: (t: string | null) => void (storedToken = t),
  };
  const config = {
    current: {
      tracking: { enabled: true, heartbeatIntervalSeconds: 60 },
      api: { heartbeatBatchSize: 10, offlineQueueEnabled: true },
      features: { locationAccess: false },
      agentVersionPolicy: { forceUpdate: false, minimumSupportedVersion: "1.0.0", latestVersion: "1.0.0", updateMessage: null },
    },
    refresh: jest.fn(async () => undefined),
    beginSession: jest.fn(),
  };
  const tracker = {
    buildHeartbeat: jest.fn(async () => ({ state: "ACTIVE", sessionId: "sess1", deviceId: "dev1", occurredAt: new Date().toISOString() })),
  };
  const queue = {
    drain: jest.fn(async () => []),
    prepend: jest.fn(async () => undefined),
    clear: jest.fn(async () => undefined),
  };
  const manager = new SessionManager(
    api as never,
    store as never,
    config as never,
    tracker as never,
    queue as never,
    logger as never,
    clock,
  );
  const events: string[] = [];
  manager.on("login-required", () => events.push("login-required"));
  manager.on("session-error", (m: string) => events.push(`session-error:${m}`));
  return { clock, api, store, config, tracker, queue, manager, logs, events };
}

async function settle() {
  await jest.advanceTimersByTimeAsync(0);
}

describe("SessionManager auth hardening (WP-16.S3)", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(console, "log").mockImplementation(() => undefined);
    jest.spyOn(console, "warn").mockImplementation(() => undefined);
    jest.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it("control: a signed-in agent uploads on every interval", async () => {
    const h = build();
    await h.manager.login("a@b.c", "pw");
    await settle();
    await jest.advanceTimersByTimeAsync(70_000);
    expect(h.api.heartbeat.mock.calls.length).toBeGreaterThanOrEqual(2);
    h.manager["stopTimers"]();
  });

  it("a revoked session stops uploading at the next heartbeat and never resumes", async () => {
    const h = build();
    await h.manager.login("a@b.c", "pw");
    await settle();
    h.queue.clear.mockClear(); // sign-in clears the queue too; only the revocation counts
    h.api.heartbeat.mockRejectedValue(
      httpError(401, "Session is no longer active.", "SESSION_REVOKED"),
    );

    await jest.advanceTimersByTimeAsync(70_000); // one heartbeat interval + jitter
    const callsAtRevocation = h.api.heartbeat.mock.calls.length;

    await jest.advanceTimersByTimeAsync(30 * 60_000); // half an hour later
    expect(h.api.heartbeat.mock.calls.length).toBe(callsAtRevocation);
    expect(h.api.refresh).not.toHaveBeenCalled(); // a revoked session is not "refreshed"
    expect(h.store.peek()).toBeNull(); // dead credential deleted
    expect(h.queue.clear).toHaveBeenCalled(); // queued batches of the dead session dropped
    expect(h.queue.prepend).not.toHaveBeenCalled(); // and the failed batch is NOT re-queued
    expect(h.events).toContain("login-required");
    expect(h.manager.sessionId).toBeNull();
  });

  it("an expired access token is refreshed, rotated into the vault and the batch is retried", async () => {
    const h = build();
    await h.manager.login("a@b.c", "pw");
    await settle();
    h.api.heartbeat.mockClear();
    h.api.heartbeat
      .mockRejectedValueOnce(httpError(401, "Unauthorized"))
      .mockResolvedValue({ accepted: 1 });

    await jest.advanceTimersByTimeAsync(70_000);

    expect(h.api.refresh).toHaveBeenCalledTimes(1);
    expect(h.store.peek()).toBe("refresh-2");
    expect(h.api.heartbeat.mock.calls.length).toBeGreaterThanOrEqual(2);
    h.manager["stopTimers"]();
  });

  it("a rejected refresh (reuse detected / revoked) ends the session and clears the credential", async () => {
    const h = build();
    await h.manager.login("a@b.c", "pw");
    await settle();
    h.api.heartbeat.mockRejectedValue(httpError(401, "Unauthorized"));
    h.api.refresh.mockRejectedValue(httpError(401, "Refresh token is invalid."));

    await jest.advanceTimersByTimeAsync(70_000);
    const calls = h.api.heartbeat.mock.calls.length;
    await jest.advanceTimersByTimeAsync(10 * 60_000);

    expect(h.api.heartbeat.mock.calls.length).toBe(calls);
    expect(h.store.peek()).toBeNull();
    expect(h.events).toContain("login-required");
  });

  it("an offline refresh keeps the credential and the session; the next tick retries", async () => {
    const h = build();
    await h.manager.login("a@b.c", "pw");
    await settle();
    h.api.heartbeat.mockRejectedValueOnce(httpError(401, "Unauthorized"));
    h.api.refresh.mockRejectedValueOnce(new Error("Unable to reach the DijiPeople server."));

    await jest.advanceTimersByTimeAsync(70_000);

    expect(h.store.peek()).toBe("refresh-1"); // NOT deleted
    expect(h.manager.sessionId).toBe("sess1"); // NOT torn down
    expect(h.events).not.toContain("login-required");
    h.manager["stopTimers"]();
  });

  it("restore() offline keeps the saved credential; restore() rejected deletes it", async () => {
    const offline = build();
    offline.store.seed("saved");
    offline.api.refresh.mockRejectedValueOnce(new Error("Unable to reach the DijiPeople server."));
    await expect(offline.manager.restore()).resolves.toBe(false);
    expect(offline.store.peek()).toBe("saved");

    const rejected = build();
    rejected.store.seed("saved");
    rejected.api.refresh.mockRejectedValueOnce(httpError(401, "Refresh token is invalid."));
    await expect(rejected.manager.restore()).resolves.toBe(false);
    expect(rejected.store.peek()).toBeNull();
  });

  it("a wall clock wound forward by hours does NOT sign the employee out", async () => {
    const h = build();
    await h.manager.login("a@b.c", "pw");
    await settle();
    h.clock.wallMs += 12 * 3600_000; // clock changed; real time did not pass

    await jest.advanceTimersByTimeAsync(70_000);

    expect(h.api.logout).not.toHaveBeenCalled();
    expect(h.manager.sessionId).toBe("sess1");
    // The server was consulted instead of the local clock being trusted.
    expect(h.api.refresh).toHaveBeenCalled();
    h.manager["stopTimers"]();
  });

  it("real elapsed time past the absolute limit ends the session locally", async () => {
    const h = build();
    await h.manager.login("a@b.c", "pw");
    await settle();
    h.clock.tick(3601_000);
    await jest.advanceTimersByTimeAsync(70_000);
    expect(h.manager.sessionId).toBeNull();
    expect(h.events.some((e) => e.startsWith("session-error:Session expired"))).toBe(true);
  });

  it("no access or refresh token ever reaches the logger", async () => {
    const h = build();
    await h.manager.login("a@b.c", "pw");
    await settle();
    h.api.heartbeat.mockRejectedValueOnce(httpError(401, "Unauthorized"));
    await jest.advanceTimersByTimeAsync(70_000);
    h.api.heartbeat.mockRejectedValue(
      httpError(401, `Session is no longer active. ${makeJwt("leak")}`, "SESSION_REVOKED"),
    );
    await jest.advanceTimersByTimeAsync(70_000);

    // The session manager passes raw reasons to the logger; the logger itself
    // redacts (see log-redaction.spec.ts). What must hold here is that the
    // manager never hands over a credential as a named field.
    const dumped = JSON.stringify(h.logs);
    expect(dumped).not.toContain("eyJ"); // the JWT in the error text was scrubbed
    expect(dumped).not.toContain("refresh-1");
    expect(dumped).not.toContain("refresh-2");
    expect(dumped).not.toMatch(/"(access|refresh)Token"/);
  });
});
