import type { Prisma } from '@prisma/client';

/*
 * DP-MASTER WP-12.S3. Who a course version is for. Empty on every dimension means everyone;
 * otherwise the dimensions are alternatives: an employee is in the audience when they hold
 * any listed role, level, team or site. The same rule exists twice on purpose, as a function
 * (a single detail read, and the unit spec) and as a database filter (a paged list), and the
 * e2e suite proves they agree so a hidden course cannot leak through search or paging.
 */
export interface Audience {
  roleKeys: readonly string[];
  levelIds: readonly string[];
  teamIds: readonly string[];
  locationIds: readonly string[];
}

export interface AudienceProfile {
  roleKeys: readonly string[];
  levelId: string | null;
  teamIds: readonly string[];
  locationId: string | null;
}

export function audienceIsOpen(a: Audience): boolean {
  return (
    a.roleKeys.length === 0 &&
    a.levelIds.length === 0 &&
    a.teamIds.length === 0 &&
    a.locationIds.length === 0
  );
}

export function audienceMatches(a: Audience, p: AudienceProfile): boolean {
  if (audienceIsOpen(a)) return true;
  return (
    a.roleKeys.some((k) => p.roleKeys.includes(k)) ||
    (p.levelId !== null && a.levelIds.includes(p.levelId)) ||
    a.teamIds.some((t) => p.teamIds.includes(t)) ||
    (p.locationId !== null && a.locationIds.includes(p.locationId))
  );
}

export function audienceWhere(
  p: AudienceProfile,
): Prisma.TrainingCourseVersionWhereInput {
  return {
    OR: [
      {
        audienceRoleKeys: { isEmpty: true },
        audienceLevelIds: { isEmpty: true },
        audienceTeamIds: { isEmpty: true },
        audienceLocationIds: { isEmpty: true },
      },
      ...(p.roleKeys.length
        ? [{ audienceRoleKeys: { hasSome: [...p.roleKeys] } }]
        : []),
      ...(p.levelId ? [{ audienceLevelIds: { has: p.levelId } }] : []),
      ...(p.teamIds.length
        ? [{ audienceTeamIds: { hasSome: [...p.teamIds] } }]
        : []),
      ...(p.locationId ? [{ audienceLocationIds: { has: p.locationId } }] : []),
    ],
  };
}

/** A stable, URL-safe course key from its first title. */
export function courseKey(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
}

/** https only: a training link is opened by every assignee, so no http, data or script URLs. */
export function isSafeHttpsUrl(value: string): boolean {
  if (value.length > 500) return false;
  try {
    const u = new URL(value);
    return (
      u.protocol === 'https:' && !u.username && !u.password && !!u.hostname
    );
  } catch {
    return false;
  }
}
