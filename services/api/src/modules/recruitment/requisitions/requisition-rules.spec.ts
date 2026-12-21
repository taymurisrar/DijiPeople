import {
  budgetVerdict,
  decisionVerdict,
  isRequisitionEditable,
} from './requisition-rules';

const subject = {
  requestedById: 'u-req',
  hiringManagerEmployeeId: 'e-hm',
  approverEmployeeId: 'e-dir',
};

describe('decisionVerdict', () => {
  it('lets the hiring manager manager decide', () => {
    expect(
      decisionVerdict(
        { userId: 'u-dir', employeeId: 'e-dir', canManage: false },
        subject,
      ),
    ).toEqual({ ok: true, via: 'LINE' });
  });
  it('never lets the requester decide, even with the override', () => {
    expect(
      decisionVerdict(
        { userId: 'u-req', employeeId: 'e-dir', canManage: true },
        subject,
      ),
    ).toEqual({ ok: false, reason: 'SELF' });
  });
  it('never lets the hiring manager decide, even with the override', () => {
    expect(
      decisionVerdict(
        { userId: 'u-hm', employeeId: 'e-hm', canManage: true },
        subject,
      ),
    ).toEqual({ ok: false, reason: 'SELF' });
  });
  it('lets HR override, and refuses anyone else', () => {
    expect(
      decisionVerdict(
        { userId: 'u-hr', employeeId: 'e-hr', canManage: true },
        subject,
      ),
    ).toEqual({ ok: true, via: 'OVERRIDE' });
    expect(
      decisionVerdict(
        { userId: 'u-x', employeeId: 'e-x', canManage: false },
        subject,
      ),
    ).toEqual({ ok: false, reason: 'NOT_APPROVER' });
  });
  it('has no line approver when the hiring manager has no manager', () => {
    expect(
      decisionVerdict(
        { userId: 'u-x', employeeId: null, canManage: false },
        { ...subject, approverEmployeeId: null },
      ),
    ).toEqual({ ok: false, reason: 'NOT_APPROVER' });
  });
});

describe('budgetVerdict', () => {
  it('fits up to the ceiling exactly', () => {
    expect(budgetVerdict(5, 3, 2)).toEqual({ fits: true, remaining: 0 });
  });
  it('refuses one past the ceiling and says by how many', () => {
    expect(budgetVerdict(5, 3, 3)).toEqual({
      fits: false,
      over: 1,
      remaining: 2,
    });
  });
  it('treats no budget as a ceiling of zero', () => {
    expect(budgetVerdict(null, 0, 1)).toEqual({
      fits: false,
      over: 1,
      remaining: 0,
    });
  });
});

describe('isRequisitionEditable', () => {
  it.each([
    ['DRAFT', true],
    ['REJECTED', true],
    ['SUBMITTED', false],
    ['APPROVED', false],
    ['CANCELLED', false],
  ])('%s -> %s', (status, expected) => {
    expect(isRequisitionEditable(status)).toBe(expected);
  });
});
