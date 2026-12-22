import {
  cleanText,
  excerpt,
  searchTerm,
  visibleArticleWhere,
} from './knowledge-rules';

describe('knowledge rules', () => {
  it('limits visibility to published articles addressed to the caller', () => {
    const where = visibleArticleWhere('t1', {
      departmentId: 'd1',
      teamIds: ['x1'],
      roleIds: ['r1'],
    });
    expect(where).toMatchObject({
      tenantId: 't1',
      status: 'PUBLISHED',
      publishedVersion: { not: null },
    });
    const or = (where.audiences as { some: { OR: unknown[] } }).some.OR;
    expect(or).toEqual([
      { type: 'ALL' },
      { type: 'DEPARTMENT', targetId: 'd1' },
      { type: 'TEAM', targetId: { in: ['x1'] } },
      { type: 'ROLE', targetId: { in: ['r1'] } },
    ]);
  });

  it('a caller with no department, team or role is addressed only by ALL', () => {
    const where = visibleArticleWhere('t1', {
      departmentId: null,
      teamIds: [],
      roleIds: [],
    });
    expect((where.audiences as { some: { OR: unknown[] } }).some.OR).toEqual([
      { type: 'ALL' },
    ]);
  });

  it('keeps markup as inert characters and strips control characters', () => {
    expect(
      cleanText('  <script>alert(1)</script>\u0000 ok\r\nnext\u0007 '),
    ).toBe('<script>alert(1)</script> ok\nnext');
  });

  it('ignores a search term that is too short and caps a long one', () => {
    expect(searchTerm('a')).toBeNull();
    expect(searchTerm('  ')).toBeNull();
    expect(searchTerm('  leave   policy ')).toBe('leave policy');
    expect(searchTerm('x'.repeat(200))).toHaveLength(80);
  });

  it('excerpts around the first match', () => {
    const body = `${'a '.repeat(100)}needle ${'b '.repeat(100)}`;
    const out = excerpt(body, 'NEEDLE');
    expect(out).toContain('needle');
    expect(out.startsWith('...')).toBe(true);
    expect(excerpt('short body', null)).toBe('short body');
  });
});
