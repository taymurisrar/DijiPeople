/*
 * Integrity gate for the configuration the server delivers (DP-MASTER
 * WP-16.S5, decision D-WP16-CONFIG: server-authenticated + versioned, not
 * separately signed).
 *
 * The config response travels over TLS from an authenticated, tenant-scoped
 * route, so it is as trustworthy as the session itself; what that does NOT
 * stop is replay and cross-tenant mix-ups by anything sitting in the middle of
 * a corporate TLS-inspecting proxy or a stale cache: an OLDER response (which
 * could re-enable window-title capture a tenant has since switched off, or
 * restore a laxer policy) or another tenant's. The server therefore stamps
 * every response with `configMeta { tenantId, version }` - `version` is the
 * settings row's last-modified time, which only moves forward - and the agent
 * refuses a response whose tenant differs from the session's or whose version
 * is lower than one it has already accepted in this session.
 *
 * The baseline is per session (reset on sign-in) so an administrator restoring
 * a database backup cannot strand agents that signed in afterwards.
 *
 * Compatibility: a server that predates `configMeta` is accepted until the
 * first versioned response is seen; after that an unversioned response is a
 * downgrade and is refused.
 */

export type ConfigIntegrityVerdict =
  | { ok: true }
  | {
      ok: false;
      reason: "tenant-mismatch" | "downgrade" | "unversioned-after-versioned" | "malformed-meta";
    };

export class ConfigIntegrityGate {
  private expectedTenantId: string | null = null;
  private acceptedVersion: number | null = null;

  /** New sign-in: forget the previous baseline, pin the tenant. */
  beginSession(tenantId: string | null): void {
    this.expectedTenantId = tenantId;
    this.acceptedVersion = null;
  }

  evaluate(meta: unknown): ConfigIntegrityVerdict {
    if (meta === undefined || meta === null) {
      return this.acceptedVersion === null
        ? { ok: true }
        : { ok: false, reason: "unversioned-after-versioned" };
    }

    const m = meta as { tenantId?: unknown; version?: unknown };
    if (
      typeof m.tenantId !== "string" ||
      typeof m.version !== "number" ||
      !Number.isFinite(m.version) ||
      m.version <= 0
    ) {
      return { ok: false, reason: "malformed-meta" };
    }

    if (this.expectedTenantId !== null && m.tenantId !== this.expectedTenantId) {
      return { ok: false, reason: "tenant-mismatch" };
    }

    if (this.acceptedVersion !== null && m.version < this.acceptedVersion) {
      return { ok: false, reason: "downgrade" };
    }

    return { ok: true };
  }

  /** Call only after `evaluate` returned ok and the config was applied. */
  accept(meta: unknown): void {
    const version = (meta as { version?: unknown } | null | undefined)?.version;
    if (typeof version === "number" && Number.isFinite(version)) {
      this.acceptedVersion = Math.max(this.acceptedVersion ?? 0, version);
    }
  }
}
