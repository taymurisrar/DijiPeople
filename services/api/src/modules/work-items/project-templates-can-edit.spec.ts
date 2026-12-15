import { ROLE_KEYS } from '../../common/constants/rbac-matrix';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { provisionedUser } from '../../common/testing/provisioned-role-user';
import { ProjectTemplatesService } from './project-templates.service';

/*
 * ITEM-0254 (ADR-0034): the server answers "may this caller edit this template" so the
 * UI never offers an edit the API refuses, without leaking the creator's id.
 */
const MANAGER = {
  userId: 'user-manager',
  tenantId: 'tenant-a',
  ...provisionedUser(ROLE_KEYS.MANAGER),
} as unknown as AuthenticatedUser;
const ADMIN = {
  userId: 'user-admin',
  tenantId: 'tenant-a',
  ...provisionedUser(ROLE_KEYS.SYSTEM_ADMIN),
} as unknown as AuthenticatedUser;

const base = {
  key: 'launch',
  name: 'Launch',
  definition: { phases: [] },
  isActive: true,
  createdAt: new Date(),
  updatedAt: new Date(),
};
const OWN = { ...base, id: 'own', createdById: 'user-manager' };
const OTHERS = { ...base, id: 'others', createdById: 'someone-else' };
const SEEDED = { ...base, id: 'seeded', createdById: null };

function service() {
  const prisma = {
    projectTemplate: {
      findMany: jest.fn(async () => [OWN, OTHERS, SEEDED]),
      findFirst: jest.fn(
        async (args: { where: { id: string } }) =>
          [OWN, OTHERS, SEEDED].find((t) => t.id === args.where.id) ?? null,
      ),
    },
  };
  return new ProjectTemplatesService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    { assertEntitled: jest.fn(async () => undefined) } as never,
  );
}

describe('template canEdit', () => {
  it('list: a tenant-wide holder can edit every template', async () => {
    const { items } = await service().list(ADMIN, true);
    expect(items.map((t) => t.canEdit)).toEqual([true, true, true]);
  });

  it('list: a scoped creator can edit only their own', async () => {
    const { items } = await service().list(MANAGER, true);
    expect(items.map((t) => [t.id, t.canEdit])).toEqual([
      ['own', true],
      ['others', false],
      ['seeded', false],
    ]);
  });

  it('findOne: same answers for a single template', async () => {
    const s = service();
    expect((await s.findOne(ADMIN, 'others')).canEdit).toBe(true);
    expect((await s.findOne(MANAGER, 'own')).canEdit).toBe(true);
    expect((await s.findOne(MANAGER, 'others')).canEdit).toBe(false);
    expect((await s.findOne(MANAGER, 'seeded')).canEdit).toBe(false);
  });

  it('never returns createdById', async () => {
    const s = service();
    const { items } = await s.list(MANAGER, true);
    for (const item of items) expect(item).not.toHaveProperty('createdById');
    expect(await s.findOne(MANAGER, 'own')).not.toHaveProperty('createdById');
    expect(await s.findOne(ADMIN, 'others')).not.toHaveProperty('createdById');
  });
});
