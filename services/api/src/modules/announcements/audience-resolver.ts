import type { PrismaService } from '../../common/prisma/prisma.service';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import type { AnnouncementCaller, AudienceType } from './announcement-rules';

/*
 * DP-MASTER WP-13.S2/S3. Who a person is for audience targeting, and everyone an audience reaches.
 * Shared by announcements and policy acknowledgement campaigns so "addressed to me" has one meaning:
 * everyone in the tenant, my department, one of my teams, or one of my roles. All of it is read for
 * the session's own tenant; nothing here accepts a tenant from a request.
 */
export type AudienceRow = { type: AudienceType; targetId: string | null };

export const RECIPIENT_CAP = 5000;

export async function resolveCaller(
  prisma: PrismaService,
  user: AuthenticatedUser,
): Promise<AnnouncementCaller> {
  const [employee, teams] = await Promise.all([
    prisma.employee.findFirst({
      where: {
        tenantId: user.tenantId,
        userId: user.userId,
        isDeleted: false,
      },
      select: { departmentId: true },
    }),
    prisma.teamMember.findMany({
      where: { tenantId: user.tenantId, userId: user.userId },
      select: { teamId: true },
    }),
  ]);
  return {
    departmentId: employee?.departmentId ?? null,
    teamIds: teams.map((t) => t.teamId),
    roleIds: user.roleIds ?? [],
  };
}

/** Everyone the audience reaches in this tenant who can sign in, as user ids. */
export async function resolveRecipients(
  prisma: PrismaService,
  tenantId: string,
  audiences: ReadonlyArray<{ type: string; targetId: string | null }>,
): Promise<string[]> {
  const targets = (type: AudienceType) =>
    audiences
      .filter((a) => a.type === type && a.targetId)
      .map((a) => a.targetId as string);
  const ids = new Set<string>();
  if (audiences.some((a) => a.type === 'ALL')) {
    const all = await prisma.user.findMany({
      where: { tenantId, status: 'ACTIVE' },
      select: { id: true },
      take: RECIPIENT_CAP,
    });
    all.forEach((u) => ids.add(u.id));
  } else {
    const [byDept, byTeam, byRole] = await Promise.all([
      prisma.employee.findMany({
        where: {
          tenantId,
          isDeleted: false,
          userId: { not: null },
          departmentId: { in: targets('DEPARTMENT') },
        },
        select: { userId: true },
        take: RECIPIENT_CAP,
      }),
      prisma.teamMember.findMany({
        where: { tenantId, teamId: { in: targets('TEAM') } },
        select: { userId: true },
        take: RECIPIENT_CAP,
      }),
      prisma.userRole.findMany({
        where: { tenantId, roleId: { in: targets('ROLE') } },
        select: { userId: true },
        take: RECIPIENT_CAP,
      }),
    ]);
    byDept.forEach((e) => e.userId && ids.add(e.userId));
    byTeam.forEach((m) => ids.add(m.userId));
    byRole.forEach((m) => ids.add(m.userId));
  }
  if (!ids.size) return [];
  const active = await prisma.user.findMany({
    where: { tenantId, status: 'ACTIVE', id: { in: [...ids] } },
    select: { id: true },
  });
  return active.map((u) => u.id);
}

/** Existence check for every department, team and role an audience names, within the tenant. */
export async function audienceTargetsExist(
  prisma: PrismaService,
  tenantId: string,
  audiences: ReadonlyArray<{ type: AudienceType; targetId: string | null }>,
): Promise<boolean> {
  const ids = (t: AudienceType) =>
    audiences.filter((a) => a.type === t).map((a) => a.targetId as string);
  if (audiences.some((a) => a.type !== 'ALL' && !a.targetId)) return false;
  const [d, t, r] = await Promise.all([
    prisma.department.count({
      where: { tenantId, id: { in: ids('DEPARTMENT') } },
    }),
    prisma.team.count({ where: { tenantId, id: { in: ids('TEAM') } } }),
    prisma.role.count({ where: { tenantId, id: { in: ids('ROLE') } } }),
  ]);
  return (
    d === ids('DEPARTMENT').length &&
    t === ids('TEAM').length &&
    r === ids('ROLE').length
  );
}

/** Display names for the departments, teams and roles an audience names, within the tenant. */
export async function audienceLabels(
  prisma: PrismaService,
  tenantId: string,
  audiences: ReadonlyArray<{ type: AudienceType; targetId: string | null }>,
) {
  const ids = (type: AudienceType) =>
    audiences
      .filter((a) => a.type === type && a.targetId)
      .map((a) => a.targetId as string);
  const [departments, teams, roles] = await Promise.all([
    prisma.department.findMany({
      where: { tenantId, id: { in: ids('DEPARTMENT') } },
      select: { id: true, name: true },
    }),
    prisma.team.findMany({
      where: { tenantId, id: { in: ids('TEAM') } },
      select: { id: true, name: true },
    }),
    prisma.role.findMany({
      where: { tenantId, id: { in: ids('ROLE') } },
      select: { id: true, name: true },
    }),
  ]);
  const names = new Map<string, string>(
    [...departments, ...teams, ...roles].map((r) => [r.id, r.name]),
  );
  return audiences.map((a) => ({
    type: a.type,
    targetId: a.targetId,
    label:
      a.type === 'ALL'
        ? 'Everyone'
        : (names.get(a.targetId ?? '') ?? 'Removed target'),
  }));
}
