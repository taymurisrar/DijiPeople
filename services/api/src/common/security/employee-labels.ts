import { Prisma, SecurityPrivilege } from '@prisma/client';
import { ENTITY_KEYS } from '../constants/rbac-matrix';
import type { AuthenticatedUser } from '../interfaces/authenticated-request.interface';
import type { PrismaService } from '../prisma/prisma.service';
import { buildScopedAccessWhere } from './rbac-query-scope';

export type EmployeeLabel = { name: string; code: string };

/**
 * Resolves display labels (name + employee code) for a set of employee ids so a
 * read model can show a person instead of an identifier.
 *
 * Tenant-owned and scoped to what the caller may read on the Employee entity:
 * an id the caller cannot see is simply absent from the map, so the screen
 * shows an unnamed row rather than a name the caller has no right to. The
 * caller's own employee READ scope is applied here rather than trusting that
 * the row's own permission (e.g. `dlp.review`) implies it.
 */
export async function resolveEmployeeLabels(
  prisma: PrismaService,
  user: AuthenticatedUser,
  employeeIds: Array<string | null | undefined>,
): Promise<Map<string, EmployeeLabel>> {
  const ids = [...new Set(employeeIds.filter((id): id is string => !!id))];
  const labels = new Map<string, EmployeeLabel>();
  if (ids.length === 0) return labels;

  const rows = await prisma.employee.findMany({
    where: {
      AND: [
        { tenantId: user.tenantId, id: { in: ids } },
        buildScopedAccessWhere<Prisma.EmployeeWhereInput>(
          user,
          ENTITY_KEYS.EMPLOYEES,
          SecurityPrivilege.READ,
          { organizationIdField: null, userIdField: 'userId' },
        ),
      ],
    },
    select: { id: true, firstName: true, lastName: true, employeeCode: true },
  });
  for (const row of rows) {
    labels.set(row.id, {
      name: `${row.firstName} ${row.lastName}`.trim(),
      code: row.employeeCode,
    });
  }
  return labels;
}
