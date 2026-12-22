import type { Prisma } from '@prisma/client';

/*
 * DP-MASTER WP-13.S2. The two decisions that make an announcement private to its audience, kept as pure
 * functions so the rule is one thing read by the feed, the single fetch and the read receipt alike.
 * An announcement is reachable by a person only when it is published, inside its schedule window and
 * addressed to them (everyone, their department, one of their teams, or one of their roles). There is
 * no other door: an id the caller is not addressed by is simply not found.
 */
export type AnnouncementCaller = {
  departmentId: string | null;
  teamIds: string[];
  roleIds: string[];
};

export const AUDIENCE_TYPES = ['ALL', 'DEPARTMENT', 'TEAM', 'ROLE'] as const;
export type AudienceType = (typeof AUDIENCE_TYPES)[number];

/** The audience rows that address this person; one definition for announcements and policy campaigns. */
export type AudienceClause = {
  type: AudienceType;
  targetId?: string | { in: string[] };
};
export function audienceClauses(caller: AnnouncementCaller): AudienceClause[] {
  const or: AudienceClause[] = [{ type: 'ALL' }];
  if (caller.departmentId) {
    or.push({ type: 'DEPARTMENT', targetId: caller.departmentId });
  }
  if (caller.teamIds.length) {
    or.push({ type: 'TEAM', targetId: { in: caller.teamIds } });
  }
  if (caller.roleIds.length) {
    or.push({ type: 'ROLE', targetId: { in: caller.roleIds } });
  }
  return or;
}

export function audienceWhere(
  caller: AnnouncementCaller,
): Prisma.AnnouncementAudienceWhereInput {
  return { OR: audienceClauses(caller) };
}

/** The announcements this person may see at `now`. Always tenant-scoped from the session. */
export function visibleWhere(
  tenantId: string,
  caller: AnnouncementCaller,
  now: Date,
): Prisma.AnnouncementWhereInput {
  return {
    tenantId,
    status: 'PUBLISHED',
    AND: [
      { OR: [{ publishAt: null }, { publishAt: { lte: now } }] },
      { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      { audiences: { some: audienceWhere(caller) } },
    ],
  };
}

/** The reason a schedule is not acceptable, or null. */
export function scheduleProblem(
  publishAt: Date | null,
  expiresAt: Date | null,
  now: Date,
): string | null {
  if (publishAt && Number.isNaN(publishAt.getTime())) {
    return 'The publish time is not a real date and time.';
  }
  if (expiresAt && Number.isNaN(expiresAt.getTime())) {
    return 'The expiry is not a real date and time.';
  }
  if (expiresAt && expiresAt.getTime() <= now.getTime()) {
    return 'The expiry has to be in the future.';
  }
  if (publishAt && expiresAt && expiresAt.getTime() <= publishAt.getTime()) {
    return 'The expiry has to be after the publish time.';
  }
  return null;
}

/** `ALL` already reaches everyone, so any other row beside it is noise and is dropped. */
export function normalizeAudiences(
  rows: ReadonlyArray<{ type: AudienceType; targetId?: string | null }>,
): Array<{ type: AudienceType; targetId: string | null }> {
  if (rows.some((r) => r.type === 'ALL'))
    return [{ type: 'ALL', targetId: null }];
  const seen = new Set<string>();
  const out: Array<{ type: AudienceType; targetId: string | null }> = [];
  for (const r of rows) {
    const key = `${r.type}:${r.targetId ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ type: r.type, targetId: r.targetId ?? null });
  }
  return out;
}
