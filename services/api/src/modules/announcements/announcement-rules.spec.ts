import {
  audienceWhere,
  normalizeAudiences,
  scheduleProblem,
  visibleWhere,
} from './announcement-rules';

const NOW = new Date('2027-01-10T10:00:00.000Z');
const HOUR = 3_600_000;
const at = (hours: number) => new Date(NOW.getTime() + hours * HOUR);

describe('announcement rules', () => {
  describe('audienceWhere', () => {
    it('always includes everyone and adds only what the caller has', () => {
      expect(
        audienceWhere({ departmentId: null, teamIds: [], roleIds: [] }),
      ).toEqual({ OR: [{ type: 'ALL' }] });
      expect(
        audienceWhere({ departmentId: 'd1', teamIds: ['t1'], roleIds: ['r1'] }),
      ).toEqual({
        OR: [
          { type: 'ALL' },
          { type: 'DEPARTMENT', targetId: 'd1' },
          { type: 'TEAM', targetId: { in: ['t1'] } },
          { type: 'ROLE', targetId: { in: ['r1'] } },
        ],
      });
    });
  });

  describe('visibleWhere', () => {
    it('is tenant scoped, published only, inside the window and addressed', () => {
      const caller = { departmentId: 'd1', teamIds: [], roleIds: [] };
      expect(visibleWhere('tenant-1', caller, NOW)).toEqual({
        tenantId: 'tenant-1',
        status: 'PUBLISHED',
        AND: [
          { OR: [{ publishAt: null }, { publishAt: { lte: NOW } }] },
          { OR: [{ expiresAt: null }, { expiresAt: { gt: NOW } }] },
          { audiences: { some: audienceWhere(caller) } },
        ],
      });
    });
  });

  describe('scheduleProblem', () => {
    it('accepts no schedule, a future expiry and an ordered window', () => {
      expect(scheduleProblem(null, null, NOW)).toBeNull();
      expect(scheduleProblem(null, at(1), NOW)).toBeNull();
      expect(scheduleProblem(at(1), at(2), NOW)).toBeNull();
    });
    it('refuses an expiry that has passed, equals now or is not after the start', () => {
      expect(scheduleProblem(null, at(-1), NOW)).toMatch(/future/);
      expect(scheduleProblem(null, NOW, NOW)).toMatch(/future/);
      expect(scheduleProblem(at(5), at(5), NOW)).toMatch(/after the publish/);
      expect(scheduleProblem(at(5), at(2), NOW)).toMatch(/after the publish/);
    });
    it('refuses dates that are not real', () => {
      expect(scheduleProblem(new Date('nope'), null, NOW)).toMatch(/publish/);
      expect(scheduleProblem(null, new Date('nope'), NOW)).toMatch(/expiry/);
    });
  });

  describe('normalizeAudiences', () => {
    it('collapses to everyone when everyone is present', () => {
      expect(
        normalizeAudiences([{ type: 'TEAM', targetId: 't1' }, { type: 'ALL' }]),
      ).toEqual([{ type: 'ALL', targetId: null }]);
    });
    it('drops duplicates and keeps distinct targets', () => {
      expect(
        normalizeAudiences([
          { type: 'TEAM', targetId: 't1' },
          { type: 'TEAM', targetId: 't1' },
          { type: 'TEAM', targetId: 't2' },
          { type: 'ROLE', targetId: 't1' },
        ]),
      ).toEqual([
        { type: 'TEAM', targetId: 't1' },
        { type: 'TEAM', targetId: 't2' },
        { type: 'ROLE', targetId: 't1' },
      ]);
    });
  });
});
