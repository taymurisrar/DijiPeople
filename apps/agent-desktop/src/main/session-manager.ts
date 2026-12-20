import { EventEmitter } from "node:events";
import { ApiClient } from "./api-client";
import { ActivityTracker } from "./activity-tracker";
import { ConfigManager } from "./config-manager";
import { OfflineQueue } from "./offline-queue";
import { SecureStore } from "./secure-store";
import { agentEnv } from "../config/env";
import { AgentLogger } from "./logger";
import { redactString } from "./log-redaction";
import {
  SessionIntegrity,
  classifyApiFailure,
  readAccessTokenLifetimeSeconds,
  systemClock,
  type SessionClock,
} from "./session-integrity";
import type {
  AgentDevicePermissions,
  AgentLocationRequest,
  AgentLocationResult,
  AgentState,
  ConnectionState,
  HeartbeatEvent,
  LoginResult,
} from "./types";

type SessionManagerEvent =
  | "login-required"
  | "authenticated"
  | "changed"
  | "update-required"
  | "location-request"
  | "session-error";

const DEFAULT_CONFIG_REFRESH_INTERVAL_SECONDS = 15 * 60;
const MIN_CONFIG_REFRESH_INTERVAL_SECONDS = 60;
const MAX_CONFIG_REFRESH_INTERVAL_SECONDS = 24 * 60 * 60;
const HEARTBEAT_JITTER_MAX_MS = 10_000;
const CONFIG_REFRESH_JITTER_MAX_MS = 60_000;

export class SessionManager extends EventEmitter {
  user: LoginResult["user"] | null = null;
  deviceId: string | null = null;
  sessionId: string | null = null;
  status: AgentState = "AWAY";
  connectionStatus: ConnectionState = "OFFLINE";
  lastHeartbeatSync: Date | null = null;

  private heartbeatTimer: NodeJS.Timeout | null = null;
  private configTimer: NodeJS.Timeout | null = null;
  private sessionExpiryTimer: NodeJS.Timeout | null = null;
  private isLoggingOut = false;
  private isApplyingSession = false;
  private isSyncingHeartbeat = false;
  private isRefreshingToken = false;
  private pendingLocationRequestIds = new Set<string>();
  private readonly integrity: SessionIntegrity;

  constructor(
    private readonly apiClient: ApiClient,
    private readonly secureStore: SecureStore,
    private readonly configManager: ConfigManager,
    private readonly activityTracker: ActivityTracker,
    private readonly offlineQueue: OfflineQueue,
    private readonly logger: AgentLogger,
    clock: SessionClock = systemClock,
  ) {
    super();
    this.integrity = new SessionIntegrity(clock);
  }

  override emit(eventName: SessionManagerEvent, ...args: unknown[]): boolean {
    return super.emit(eventName, ...args);
  }

  async restore(): Promise<boolean> {
    const refreshToken = await this.secureStore.getRefreshToken();

    if (!refreshToken) {
      this.resetSessionState();
      return false;
    }

    try {
      const result = await this.apiClient.refresh(refreshToken);

      await this.applyLoginResult(result);
      await this.secureStore.setRefreshToken(result.tokens.refreshToken);
      this.logger.info("agent.session.restored", { userId: result.user.id });

      return true;
    } catch (error) {
      const reason = this.normalizeSessionError(error);
      const keep = shouldRetainSavedCredential(error, reason);

      // WP-16.S3: an offline start (DNS, timeout, 5xx) says nothing about the
      // credential. Deleting it there forced a full re-login after every
      // restart that happened to be offline.
      if (!keep) {
        await this.safeClearRefreshToken();
      }

      this.resetSessionState();
      this.emit("session-error", reason);
      this.emit("login-required");
      this.logger.warn("agent.session.restore_failed", {
        reason,
        savedCredentialRetained: keep,
      });

      return false;
    }
  }

  async resumeSavedSession(): Promise<void> {
    if (this.isApplyingSession) {
      throw new Error("A sign-in request is already in progress.");
    }

    const refreshToken = await this.secureStore.getRefreshToken();

    if (!refreshToken) {
      throw new Error(
        "No saved session is available. Sign in with your credentials.",
      );
    }

    try {
      const result = await this.apiClient.refresh(refreshToken, {
        startNewSession: true,
      });

      await this.applyLoginResult(result);
      await this.secureStore.setRefreshToken(result.tokens.refreshToken);
      this.logger.info("agent.session.resumed", { userId: result.user.id });
    } catch (error) {
      await this.safeClearRefreshToken();
      this.resetSessionState();
      this.logger.warn("agent.session.resume_failed", {
        reason: this.normalizeSessionError(error),
      });
      throw error;
    }
  }

  async login(email: string, password: string): Promise<void> {
    if (this.isApplyingSession) {
      throw new Error("A sign-in request is already in progress.");
    }

    try {
      const result = await this.apiClient.login(email, password);

      await this.applyLoginResult(result);
      await this.secureStore.setRefreshToken(result.tokens.refreshToken);
      this.logger.info("agent.auth.login_success", {
        userId: result.user.id,
        tenantId: result.tenant.id,
      });
    } catch (error) {
      this.resetSessionState();
      this.logger.warn("agent.auth.login_failed", {
        reason: this.normalizeSessionError(error),
      });
      throw error;
    }
  }

  async logout(showLogin = true): Promise<void> {
    if (this.isLoggingOut) return;

    this.isLoggingOut = true;

    try {
      const refreshToken = await this.secureStore.getRefreshToken();

      if (this.sessionId && this.deviceId) {
        await this.apiClient
          .endSession(this.sessionId, this.deviceId)
          .catch(() => undefined);
      }

      if (refreshToken) {
        await this.apiClient.logout(refreshToken).catch(() => undefined);
      }

      await this.safeClearRefreshToken();
      await this.offlineQueue.clear().catch(() => undefined);

      this.resetSessionState();
      this.logger.info("agent.auth.logout", { showLogin });

      if (showLogin) {
        this.emit("login-required");
      }

      this.emit("changed");
    } finally {
      this.isLoggingOut = false;
    }
  }

  async stopForAppQuit(): Promise<void> {
    this.stopTimers();

    if (this.sessionId && this.deviceId) {
      await this.apiClient
        .endSession(this.sessionId, this.deviceId)
        .catch(() => undefined);
    }

    this.resetSessionState();
    this.logger.info("agent.session.stopped_for_app_quit");
  }

  async updateDevicePermissions(
    permissions: AgentDevicePermissions,
  ): Promise<void> {
    if (!this.deviceId) {
      throw new Error(
        "A registered device is required before permissions can be saved.",
      );
    }

    await this.apiClient.updateDevicePermissions(this.deviceId, permissions);
    this.logger.info("agent.device_permissions.updated", {
      deviceId: this.deviceId,
      cameraPermission: permissions.cameraPermission,
      microphonePermission: permissions.microphonePermission,
      locationPermission: permissions.locationPermission,
    });
    this.emit("changed");
  }

  async completeLocationRequest(result: AgentLocationResult): Promise<void> {
    if (!this.deviceId) {
      throw new Error(
        "A registered device is required before location can be submitted.",
      );
    }

    await this.apiClient.updateLocationRequestResult({
      ...result,
      deviceId: this.deviceId,
    });
    this.pendingLocationRequestIds.delete(result.requestId);
    this.emit("changed");
  }

  /**
   * Lets a request the employee never answered be prompted again on a later
   * heartbeat, instead of staying silently suppressed until it expires.
   */
  releaseLocationRequest(requestId: string): void {
    this.pendingLocationRequestIds.delete(requestId);
  }

  async syncHeartbeat(): Promise<void> {
    if (!this.sessionId || !this.deviceId) {
      return;
    }

    if (await this.enforceLocalSessionPolicy()) {
      return;
    }

    if (this.integrity.accessTokenDueForRefresh(agentEnv.sessionRefreshThresholdSeconds)) {
      await this.refreshAccessToken();
      // A refresh the server refused ends the session; do not upload under it.
      if (!this.sessionId || !this.deviceId) return;
    }

    if (this.isSyncingHeartbeat) {
      return;
    }

    this.isSyncingHeartbeat = true;

    let requeueEvents: HeartbeatEvent[] = [];

    try {
      const event = await this.activityTracker.buildHeartbeat({
        config: this.configManager.current,
        sessionId: this.sessionId,
        deviceId: this.deviceId,
        agentVersion: this.apiClient.deviceInfo.agentVersion,
      });

      this.status = event.state;
      this.integrity.touch();

      // One slot is reserved for the event built above, so a full queue cannot
      // push the batch past the size the API accepts.
      const queued = await this.offlineQueue.drain(
        Math.max(1, this.configManager.current.api.heartbeatBatchSize - 1),
      );

      const validQueued = queued.filter(
        (queuedEvent) =>
          queuedEvent.sessionId === this.sessionId &&
          queuedEvent.deviceId === this.deviceId,
      );

      const droppedQueued = queued.length - validQueued.length;

      if (droppedQueued > 0) {
        this.logger.warn("agent.heartbeat.dropped_stale_queued", {
          dropped: droppedQueued,
          drained: queued.length,
        });
      }

      requeueEvents = [...validQueued, event];

      await this.sendHeartbeatBatch(requeueEvents, "normal");
      await this.pollLocationRequest();

      requeueEvents = [];
    } catch (error) {
      const errorMessage = this.normalizeSessionError(error);
      const failure = classifyApiFailure(error, "request");

      this.logger.warn("agent.heartbeat.failed", {
        reason: errorMessage,
        kind: failure,
      });

      if (failure === "SESSION_ENDED") {
        // Revoked / expired on the server. Retrying, or queueing these events,
        // would only replay data the server has already refused.
        requeueEvents = [];
        await this.endSessionTerminally(errorMessage);
        return;
      }

      if (failure === "ACCESS_EXPIRED") {
        const refreshed = await this.refreshAccessToken();

        if (refreshed && requeueEvents.length > 0) {
          try {
            await this.sendHeartbeatBatch(requeueEvents, "after-refresh");
            requeueEvents = [];
            return;
          } catch (retryError) {
            this.logger.warn("agent.heartbeat.retry_failed", {
              reason: this.normalizeSessionError(retryError),
            });
          }
        }

        // The refresh was refused and the session is gone: nothing to queue.
        if (!this.sessionId) {
          return;
        }
      }

      this.connectionStatus = "OFFLINE";

      if (
        requeueEvents.length > 0 &&
        this.configManager.current.api.offlineQueueEnabled &&
        agentEnv.offlineQueueEnabled
      ) {
        await this.offlineQueue.prepend(requeueEvents).catch(() => {
          this.logger.error("agent.offline_queue.persist_failed");

          this.emit(
            "session-error",
            "Unable to save offline heartbeat events.",
          );
        });
      }

      this.emit("session-error", errorMessage);
    } finally {
      this.isSyncingHeartbeat = false;

      this.emit("changed");
    }
  }

  private async sendHeartbeatBatch(
    events: HeartbeatEvent[],
    mode: "normal" | "after-refresh",
  ): Promise<void> {
    const response = await this.apiClient.heartbeat(events);

    this.logger.info("agent.heartbeat.synced", {
      mode,
      accepted: response.accepted,
    });

    this.connectionStatus = "ONLINE";
    this.lastHeartbeatSync = new Date();
  }

  private async pollLocationRequest(): Promise<void> {
    if (!this.deviceId || !this.sessionId) return;
    if (!this.configManager.current.features.locationAccess) return;

    try {
      const request = await this.apiClient.getPendingLocationRequest(
        this.deviceId,
      );

      if (!request || this.pendingLocationRequestIds.has(request.id)) {
        return;
      }

      this.pendingLocationRequestIds.add(request.id);
      this.emit("location-request", request);
    } catch (error) {
      this.logger.warn("agent.location_request.poll_failed", {
        reason: this.normalizeSessionError(error),
      });
    }
  }

  private async refreshAccessToken(): Promise<boolean> {
    if (this.isRefreshingToken) {
      return false;
    }

    this.isRefreshingToken = true;

    try {
      const refreshToken = await this.secureStore.getRefreshToken();

      if (!refreshToken) {
        await this.endSessionTerminally("No saved session is available.");
        return false;
      }

      const result = await this.apiClient.refresh(refreshToken);

      this.apiClient.setAccessToken(result.tokens.accessToken);
      this.integrity.setAccessTokenLifetime(
        readAccessTokenLifetimeSeconds(result.tokens.accessToken),
      );
      this.integrity.acknowledgeServerVerification();
      this.user = result.user;
      this.deviceId = result.device.id;

      // The server has already rotated the old token. If this write fails the
      // next refresh presents a dead token, which the server treats as reuse
      // and answers by ending the session, so the failure must not be silent.
      await this.secureStore.setRefreshToken(result.tokens.refreshToken);

      this.logger.info("agent.session.token_refreshed");

      return true;
    } catch (error) {
      const reason = this.normalizeSessionError(error);

      // A refresh that could not reach the server is not a revocation. Keep the
      // session and the credential; the next heartbeat tick retries.
      if (classifyApiFailure(error, "refresh") === "TRANSIENT") {
        this.logger.warn("agent.session.token_refresh_deferred", { reason });
        return false;
      }

      this.logger.warn("agent.session.token_refresh_failed", { reason });

      await this.endSessionTerminally(reason, {
        retainCredential: shouldRetainSavedCredential(error, reason),
      });

      return false;
    } finally {
      this.isRefreshingToken = false;
    }
  }

  /**
   * The server has ended this session (revoked, expired, device removed, token
   * reuse) or the saved credential is dead. Everything that could upload stops
   * NOW: timers, the queued batches of the dead session and the credential.
   * WP-16.S3 acceptance: a revoked session stops uploading within one refresh
   * interval, never lingers retrying a request the server will always refuse.
   */
  private async endSessionTerminally(
    reason: string,
    options: { retainCredential?: boolean } = {},
  ): Promise<void> {
    if (!options.retainCredential) {
      await this.safeClearRefreshToken();
    }
    await this.offlineQueue.clear().catch(() => undefined);
    this.resetSessionState();
    this.apiClient.setAccessToken(null);
    this.logger.warn("agent.session.ended_by_server", { reason });
    this.emit("session-error", reason);
    this.emit("login-required");
    this.emit("changed");
  }

  private async applyLoginResult(result: LoginResult): Promise<void> {
    this.isApplyingSession = true;

    try {
      this.stopTimers();

      this.apiClient.setAccessToken(result.tokens.accessToken);

      this.user = result.user;
      this.deviceId = result.device.id;
      this.sessionId = null;
      this.status = "AWAY";
      this.connectionStatus = "ONLINE";
      this.lastHeartbeatSync = null;
      this.configManager.beginSession(result.tenant.id);
      this.integrity.begin();
      this.integrity.setAccessTokenLifetime(
        readAccessTokenLifetimeSeconds(result.tokens.accessToken),
      );

      this.emit("changed");

      await this.configManager.refresh().catch((error) => {
        this.logger.warn("agent.session.config_refresh_failed", {
          reason: this.normalizeSessionError(error),
        });
      });

      const registered = await this.apiClient.registerDevice();

      this.deviceId = registered.id;

      if (
        isVersionBlocked(
          this.apiClient.deviceInfo.agentVersion,
          this.configManager.current,
        )
      ) {
        this.logger.warn("agent.session.version_blocked", {
          currentVersion: this.apiClient.deviceInfo.agentVersion,
        });

        this.connectionStatus = "ONLINE";

        this.emit(
          "update-required",
          this.configManager.current.agentVersionPolicy,
        );
        this.emit("authenticated");
        this.emit("changed");

        return;
      }

      const session = await this.apiClient.startSession(this.deviceId);

      this.sessionId = session.id;
      this.connectionStatus = "ONLINE";
      this.status = "ACTIVE";

      await this.offlineQueue.clear().catch(() => undefined);

      this.emit("authenticated");
      this.emit("changed");

      this.startTimers();
    } catch (error) {
      this.logger.warn("agent.session.apply_failed", {
        reason: this.normalizeSessionError(error),
      });

      this.resetSessionState();
      throw error;
    } finally {
      this.isApplyingSession = false;
    }
  }

  private startTimers(): void {
    this.stopTimers();

    const heartbeatMs = this.resolveHeartbeatIntervalMs();

    if (!Number.isFinite(heartbeatMs) || heartbeatMs <= 0) {
      this.emit(
        "session-error",
        "Invalid heartbeat interval configuration received from server or environment.",
      );
      return;
    }

    const heartbeatIntervalWithJitter =
      heartbeatMs + Math.floor(Math.random() * HEARTBEAT_JITTER_MAX_MS);

    this.heartbeatTimer = setInterval(() => {
      void this.syncHeartbeat();
    }, heartbeatIntervalWithJitter);

    const configRefreshMs = this.resolveConfigRefreshIntervalMs();
    const configRefreshIntervalWithJitter =
      configRefreshMs +
      Math.floor(Math.random() * CONFIG_REFRESH_JITTER_MAX_MS);

    this.configTimer = setInterval(() => {
      void this.refreshConfigWithAuthRecovery();
    }, configRefreshIntervalWithJitter);

    this.sessionExpiryTimer = setInterval(() => {
      void this.enforceSessionPolicy();
    }, 60 * 1000);

    void this.syncHeartbeat();
  }

  private resolveHeartbeatIntervalMs(): number {
    const intervalSeconds =
      this.configManager.current.tracking.heartbeatIntervalSeconds ||
      agentEnv.heartbeatIntervalSeconds;

    return intervalSeconds * 1000;
  }

  private resolveConfigRefreshIntervalMs(): number {
    const envValue = Number(process.env.AGENT_CONFIG_REFRESH_INTERVAL_SECONDS);

    const intervalSeconds =
      Number.isFinite(envValue) && envValue > 0
        ? envValue
        : DEFAULT_CONFIG_REFRESH_INTERVAL_SECONDS;

    const normalizedSeconds = Math.min(
      Math.max(
        Math.floor(intervalSeconds),
        MIN_CONFIG_REFRESH_INTERVAL_SECONDS,
      ),
      MAX_CONFIG_REFRESH_INTERVAL_SECONDS,
    );

    return normalizedSeconds * 1000;
  }

  private async refreshConfigWithAuthRecovery(): Promise<void> {
    try {
      await this.configManager.refresh();
    } catch (error) {
      const failure = classifyApiFailure(error, "request");

      if (failure === "SESSION_ENDED") {
        await this.endSessionTerminally(this.normalizeSessionError(error));
      } else if (failure === "ACCESS_EXPIRED") {
        const refreshed = await this.refreshAccessToken();

        if (refreshed) {
          await this.configManager.refresh().catch(() => undefined);
        }
      }
    } finally {
      this.emit("changed");
    }
  }

  private async enforceSessionPolicy(): Promise<void> {
    if (!this.sessionId || !this.deviceId) {
      return;
    }

    await this.enforceLocalSessionPolicy();
  }

  /**
   * Local idle/absolute policy on a monotonic clock. Returns true when the
   * session ended. A wall-clock jump never ends a session by itself: the server
   * is asked instead (WP-16.S3 session integrity on clock skew).
   */
  private async enforceLocalSessionPolicy(): Promise<boolean> {
    const verdict = this.integrity.evaluateLocalPolicy({
      absoluteSeconds: agentEnv.sessionAbsoluteTimeoutSeconds,
      idleSeconds: agentEnv.sessionIdleTimeoutSeconds,
    });

    if (verdict === "VERIFY_WITH_SERVER") {
      this.logger.warn("agent.session.clock_discontinuity", {
        driftMs: this.integrity.clockDiscontinuityMs(),
      });
      await this.refreshAccessToken();
      return !this.sessionId;
    }

    if (verdict === "EXPIRED") {
      await this.logout(true);
      this.emit(
        "session-error",
        "Session expired based on configured agent session policy.",
      );
      return true;
    }

    return false;
  }

  private stopTimers(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
    }

    if (this.configTimer) {
      clearInterval(this.configTimer);
    }

    if (this.sessionExpiryTimer) {
      clearInterval(this.sessionExpiryTimer);
    }

    this.heartbeatTimer = null;
    this.configTimer = null;
    this.sessionExpiryTimer = null;
  }

  private resetSessionState(): void {
    this.stopTimers();

    this.user = null;
    this.deviceId = null;
    this.sessionId = null;
    this.status = "AWAY";
    this.connectionStatus = "OFFLINE";
    this.lastHeartbeatSync = null;
    this.integrity.reset();
    this.isSyncingHeartbeat = false;
  }

  private async safeClearRefreshToken(): Promise<void> {
    await this.secureStore.clearRefreshToken().catch(() => undefined);
  }

  private normalizeSessionError(error: unknown): string {
    // Scrubbed here as well as in the logger: this string is also emitted to the
    // UI and compared by the retry logic, so it must never carry a credential.
    return redactString(
      error instanceof Error ? error.message : "Unexpected session error.",
    );
  }
}

function isVersionBlocked(
  currentVersion: string,
  config: ConfigManager["current"],
): boolean {
  return (
    config.agentVersionPolicy.forceUpdate ||
    compareVersions(
      currentVersion,
      config.agentVersionPolicy.minimumSupportedVersion,
    ) < 0
  );
}

function compareVersions(a: string, b: string): number {
  const left = a.split(".").map((part) => Number.parseInt(part, 10) || 0);
  const right = b.split(".").map((part) => Number.parseInt(part, 10) || 0);
  const length = Math.max(left.length, right.length);

  for (let index = 0; index < length; index += 1) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0);

    if (diff !== 0) {
      return diff;
    }
  }

  return 0;
}

/**
 * Whether a failed refresh should leave the saved credential in the vault.
 *
 * Kept: anything that is not a verdict on the credential (offline, 5xx, 429) and
 * the two documented "resume later" answers, so the employee can pick the saved
 * session back up. Deleted: every other rejection by the server.
 */
function shouldRetainSavedCredential(error: unknown, message: string): boolean {
  if (classifyApiFailure(error, "refresh") === "TRANSIENT") {
    return true;
  }

  return isReusableSavedSessionError(message);
}

function isReusableSavedSessionError(message: string): boolean {
  const normalized = message.toLowerCase();

  return (
    normalized.includes("agent session has expired") ||
    normalized.includes("agent session expired due to inactivity") ||
    normalized.includes(
      "session expired based on configured agent session policy",
    )
  );
}
