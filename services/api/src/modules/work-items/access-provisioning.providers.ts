import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/*
 * DP-MASTER WP-14.S6. The contract between an access request and whatever carries the change
 * out (an MDM, an identity provider, a person with a ticket).
 *
 * What an adapter is given is deliberately small: opaque ids and the resource's code. It is
 * never given a name, an email, a document or any content, and it is never asked for any:
 * DLP content capture stays disabled and an adapter has no way to turn it on.
 *
 * Every operation is IDEMPOTENT on `idempotencyKey`, which is the same for every try at the
 * same request and operation. A provider that already applied the change recognises the retry
 * and answers with the original result instead of applying it twice. Delivery can be
 * uncertain (a timeout, a lost response): that is its own outcome and is never read as success.
 *
 * Only two providers exist here and no real MDM or IdP integration does:
 *   - `manual`  hands the work to a person; the answer is always PENDING and the request moves
 *               only when a person confirms it (the S3 routes).
 *   - `mock`    a test double with scripted outcomes, available outside production or when
 *               ACCESS_PROVISIONING_MOCK_ENABLED=true. It is what proves retries, uncertain
 *               delivery and callbacks.
 */
export type ProvisioningOperation = 'PROVISION' | 'REVOKE';

export type ProvisioningContext = {
  tenantId: string;
  attemptId: string;
  attemptNo: number;
  operation: ProvisioningOperation;
  idempotencyKey: string;
  resourceKey: string;
  /** The person the access is for, as an opaque id. */
  subjectId: string;
  /** Adapter settings from the catalogue entry. Never a secret. */
  config: Record<string, unknown> | null;
};

export type ProvisioningOutcome =
  | { kind: 'CONFIRMED'; externalReference: string }
  | { kind: 'PENDING' }
  | { kind: 'FAILED'; reason: string }
  | { kind: 'UNCERTAIN'; reason: string };

export interface AccessProvisioningProvider {
  readonly key: string;
  readonly label: string;
  execute(context: ProvisioningContext): Promise<ProvisioningOutcome>;
}

export const MANUAL_PROVIDER_KEY = 'manual';
export const MOCK_PROVIDER_KEY = 'mock';

class ManualProvider implements AccessProvisioningProvider {
  readonly key = MANUAL_PROVIDER_KEY;
  readonly label = 'Manual';
  execute(): Promise<ProvisioningOutcome> {
    return Promise.resolve({ kind: 'PENDING' });
  }
}

export const MOCK_SCRIPT_STEPS = [
  'CONFIRMED',
  'FAILED',
  'UNCERTAIN',
  'LOST_RESPONSE',
  'PENDING',
] as const;
export type MockScriptStep = (typeof MOCK_SCRIPT_STEPS)[number];

/**
 * A scripted double. Try N follows script step N (the last step repeats):
 *   CONFIRMED      applies the change (once per key) and answers
 *   LOST_RESPONSE  applies the change, then the answer never arrives (uncertain delivery)
 *   UNCERTAIN      did not apply it, but the caller cannot know that
 *   FAILED / PENDING as named
 * `applied` is what a real provider would hold: one entry per idempotency key, so a retry of
 * an operation that was already applied does not apply it a second time.
 */
export class MockProvider implements AccessProvisioningProvider {
  readonly key = MOCK_PROVIDER_KEY;
  readonly label = 'Mock (testing)';
  private readonly applied = new Map<string, string>();
  private appliedTotal = 0;

  appliedCount(idempotencyKey?: string): number {
    if (idempotencyKey === undefined) return this.appliedTotal;
    return this.applied.has(idempotencyKey) ? 1 : 0;
  }

  reset(): void {
    this.applied.clear();
    this.appliedTotal = 0;
  }

  private apply(key: string): string {
    const existing = this.applied.get(key);
    if (existing) return existing;
    const reference = `MOCK-${key.slice(0, 8)}-${this.applied.size + 1}`;
    this.applied.set(key, reference);
    this.appliedTotal += 1;
    return reference;
  }

  execute(context: ProvisioningContext): Promise<ProvisioningOutcome> {
    const raw = (context.config as { script?: unknown } | null)?.script;
    const script = (Array.isArray(raw) ? raw : []).filter(
      (step): step is MockScriptStep =>
        (MOCK_SCRIPT_STEPS as readonly string[]).includes(step as string),
    );
    const step: MockScriptStep =
      script.length === 0
        ? 'CONFIRMED'
        : script[Math.min(context.attemptNo, script.length) - 1];
    switch (step) {
      case 'CONFIRMED':
        return Promise.resolve({
          kind: 'CONFIRMED',
          externalReference: this.apply(context.idempotencyKey),
        });
      case 'LOST_RESPONSE':
        this.apply(context.idempotencyKey);
        return Promise.reject(new Error('The provider did not answer.'));
      case 'UNCERTAIN':
        return Promise.resolve({
          kind: 'UNCERTAIN',
          reason: 'The provider did not confirm either way.',
        });
      case 'FAILED':
        return Promise.resolve({
          kind: 'FAILED',
          reason: 'The provider refused the change.',
        });
      case 'PENDING':
        return Promise.resolve({ kind: 'PENDING' });
    }
  }
}

@Injectable()
export class AccessProvisioningRegistry {
  private readonly manual = new ManualProvider();
  readonly mock = new MockProvider();

  constructor(private readonly config: ConfigService) {}

  private mockEnabled(): boolean {
    const flag = this.config.get<string>('ACCESS_PROVISIONING_MOCK_ENABLED');
    if (flag === 'true') return true;
    if (flag === 'false') return false;
    return this.config.get<string>('NODE_ENV') !== 'production';
  }

  /** The providers a catalogue entry may name here. */
  available(): Array<{ key: string; label: string }> {
    const all: AccessProvisioningProvider[] = [this.manual];
    if (this.mockEnabled()) all.push(this.mock);
    return all.map((p) => ({ key: p.key, label: p.label }));
  }

  get(key: string): AccessProvisioningProvider | null {
    if (key === MANUAL_PROVIDER_KEY) return this.manual;
    if (key === MOCK_PROVIDER_KEY && this.mockEnabled()) return this.mock;
    return null;
  }
}
