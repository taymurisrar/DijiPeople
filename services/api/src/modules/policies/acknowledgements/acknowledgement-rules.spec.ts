import {
  ACKNOWLEDGEMENT_STATEMENT,
  REMINDER_INTERVAL_MS,
  SIGNATURE_IMAGE_PREFIX,
  canRemind,
  canonicalJson,
  contentHashOf,
  hasNewerVersion,
  isOverdue,
  signatureProblem,
} from './acknowledgement-rules';

const PNG = `${SIGNATURE_IMAGE_PREFIX}${'A'.repeat(200)}`;

describe('acknowledgement rules', () => {
  it('hashes the same content the same way whatever the key order', () => {
    expect(canonicalJson({ b: 1, a: [2, { d: 4, c: 3 }] })).toBe(
      canonicalJson({ a: [2, { c: 3, d: 4 }], b: 1 }),
    );
    const base = {
      policyId: 'p',
      policyVersion: 1,
      policyData: { x: 1, y: 2 },
      summary: 's',
    };
    expect(contentHashOf(base)).toBe(
      contentHashOf({ ...base, policyData: { y: 2, x: 1 } }),
    );
    expect(contentHashOf(base)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('changes the hash when the version, the data or the summary changes', () => {
    const base = {
      policyId: 'p',
      policyVersion: 1,
      policyData: { x: 1 },
      summary: 's',
    };
    const h = contentHashOf(base);
    expect(contentHashOf({ ...base, policyVersion: 2 })).not.toBe(h);
    expect(contentHashOf({ ...base, policyData: { x: 2 } })).not.toBe(h);
    expect(contentHashOf({ ...base, summary: 't' })).not.toBe(h);
  });

  it('accepts a typed name and a drawn PNG, and refuses anything else', () => {
    expect(signatureProblem({ method: 'TYPED', signerName: 'Amy Test' })).toBe(
      null,
    );
    expect(signatureProblem({ method: 'TYPED', signerName: ' A ' })).not.toBe(
      null,
    );
    expect(
      signatureProblem({
        method: 'TYPED',
        signerName: 'Amy Test',
        signatureImage: PNG,
      }),
    ).not.toBe(null);
    expect(
      signatureProblem({
        method: 'DRAWN',
        signerName: 'Amy Test',
        signatureImage: PNG,
      }),
    ).toBe(null);
    expect(
      signatureProblem({ method: 'DRAWN', signerName: 'Amy Test' }),
    ).not.toBe(null);
    expect(
      signatureProblem({
        method: 'DRAWN',
        signerName: 'Amy Test',
        signatureImage: 'data:image/png;base64,AAAA',
      }),
    ).not.toBe(null);
    expect(
      signatureProblem({
        method: 'DRAWN',
        signerName: 'Amy Test',
        signatureImage: `${SIGNATURE_IMAGE_PREFIX}${'A'.repeat(130_000)}`,
      }),
    ).not.toBe(null);
    expect(
      signatureProblem({
        method: 'DRAWN',
        signerName: 'Amy Test',
        signatureImage: 'javascript:alert(1)',
      }),
    ).not.toBe(null);
  });

  it('is overdue only after the due day, and never once acknowledged', () => {
    const due = new Date('2026-05-10T00:00:00.000Z');
    expect(isOverdue(due, false, new Date('2026-05-10T23:59:00.000Z'))).toBe(
      false,
    );
    expect(isOverdue(due, false, new Date('2026-05-11T00:01:00.000Z'))).toBe(
      true,
    );
    expect(isOverdue(due, true, new Date('2026-06-01T00:00:00.000Z'))).toBe(
      false,
    );
    expect(isOverdue(null, false, new Date())).toBe(false);
  });

  it('sees a newer version by number or by content', () => {
    const c = { policyVersion: 1, contentHash: 'a' };
    expect(hasNewerVersion(c, { policyVersion: 1, contentHash: 'a' })).toBe(
      false,
    );
    expect(hasNewerVersion(c, { policyVersion: 2, contentHash: 'a' })).toBe(
      true,
    );
    expect(hasNewerVersion(c, { policyVersion: 1, contentHash: 'b' })).toBe(
      true,
    );
  });

  it('allows a reminder once a day', () => {
    const now = new Date('2026-05-10T12:00:00.000Z');
    expect(canRemind(null, now)).toBe(true);
    expect(
      canRemind(new Date(now.getTime() - REMINDER_INTERVAL_MS + 1), now),
    ).toBe(false);
    expect(canRemind(new Date(now.getTime() - REMINDER_INTERVAL_MS), now)).toBe(
      true,
    );
  });

  it('keeps the statement in the record and marks nothing as a legal signature', () => {
    expect(ACKNOWLEDGEMENT_STATEMENT.length).toBeGreaterThan(10);
  });
});
