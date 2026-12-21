import { certificateVerdict, courseVerdict } from './qualification-eligibility';

describe('qualification verdicts', () => {
  it('a certificate counts only while verified and unexpired', () => {
    expect(certificateVerdict(['VALID'])).toEqual({ met: true });
    expect(certificateVerdict(['EXPIRING'])).toEqual({ met: true });
    expect(certificateVerdict(['EXPIRED', 'VALID'])).toEqual({ met: true });
    expect(certificateVerdict([])).toEqual({ met: false, reason: 'MISSING' });
    expect(certificateVerdict(['SUPERSEDED'])).toEqual({
      met: false,
      reason: 'MISSING',
    });
    expect(certificateVerdict(['EXPIRED'])).toEqual({
      met: false,
      reason: 'EXPIRED',
    });
    expect(certificateVerdict(['REVOKED'])).toEqual({
      met: false,
      reason: 'REVOKED',
    });
    expect(certificateVerdict(['PENDING'])).toEqual({
      met: false,
      reason: 'NOT_VERIFIED',
    });
  });

  it('names the nearest miss: pending, then expired, then revoked', () => {
    expect(certificateVerdict(['REVOKED', 'EXPIRED'])).toEqual({
      met: false,
      reason: 'EXPIRED',
    });
    expect(certificateVerdict(['REVOKED', 'EXPIRED', 'PENDING'])).toEqual({
      met: false,
      reason: 'NOT_VERIFIED',
    });
  });

  it('a course counts when an assignment of it is completed', () => {
    expect(courseVerdict(['COMPLETED', 'CANCELLED'])).toEqual({ met: true });
    expect(courseVerdict(['IN_PROGRESS'])).toEqual({
      met: false,
      reason: 'NOT_COMPLETED',
    });
    expect(courseVerdict(['SUBMITTED'])).toEqual({
      met: false,
      reason: 'NOT_COMPLETED',
    });
    expect(courseVerdict(['CANCELLED'])).toEqual({
      met: false,
      reason: 'MISSING',
    });
    expect(courseVerdict([])).toEqual({ met: false, reason: 'MISSING' });
  });
});
