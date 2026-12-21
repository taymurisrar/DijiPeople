import { isPlanEditable, reviewVerdict } from './development-rules';

describe('development review rule', () => {
  const subject = { employeeId: 'e1', managerEmployeeId: 'm1' };

  it('lets the direct manager decide', () => {
    expect(
      reviewVerdict({ employeeId: 'm1', canManage: false }, subject),
    ).toEqual({ ok: true, via: 'MANAGER' });
  });

  it('never lets anyone, HR included, decide their own', () => {
    expect(
      reviewVerdict({ employeeId: 'e1', canManage: true }, subject),
    ).toEqual({ ok: false, reason: 'SELF' });
  });

  it('lets a manager of the module override, and nobody else', () => {
    expect(
      reviewVerdict({ employeeId: 'h1', canManage: true }, subject),
    ).toEqual({ ok: true, via: 'OVERRIDE' });
    expect(
      reviewVerdict({ employeeId: 'x1', canManage: false }, subject),
    ).toEqual({ ok: false, reason: 'NOT_REVIEWER' });
    expect(
      reviewVerdict(
        { employeeId: 'm1', canManage: false },
        { employeeId: 'e1', managerEmployeeId: null },
      ),
    ).toEqual({ ok: false, reason: 'NOT_REVIEWER' });
  });

  it('allows editing only a draft or a returned plan', () => {
    expect(isPlanEditable('DRAFT')).toBe(true);
    expect(isPlanEditable('REJECTED')).toBe(true);
    expect(isPlanEditable('SUBMITTED')).toBe(false);
    expect(isPlanEditable('APPROVED')).toBe(false);
  });
});
