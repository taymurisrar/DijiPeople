import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { WorkflowActionType } from '@prisma/client';

import { WorkflowsService } from './workflows.service';
import {
  WORKFLOW_ACTION_REGISTRY,
  WORKFLOW_EVENTS,
  buildWiredWorkflowEvent,
  isRegisteredWorkflowAction,
  workflowTransitionId,
  type WorkflowEventDefinition,
} from './workflow-registry';

/**
 * DP-MASTER WP-03.S6. The registry is only a single source of truth if the
 * source cannot drift away from it, so this reads the producers.
 *
 * Reading source is CRLF-sensitive in this repository (a `\n` literal matches
 * nothing on a Windows checkout and everything on CI), so every pattern uses
 * `\r?\n` and every file is normalised first.
 */
const API_ROOT = join(__dirname, '..', '..', '..');
const SRC = join(API_ROOT, 'src');
const REPO_ROOT = join(API_ROOT, '..', '..');

function listSource(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return listSource(full);
    return full.endsWith('.ts') && !full.endsWith('.spec.ts') ? [full] : [];
  });
}

const read = (file: string) =>
  readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const repoPath = (file: string) =>
  relative(REPO_ROOT, file).split(sep).join('/');

const sources = listSource(SRC).map((file) => ({
  file,
  path: repoPath(file),
  text: read(file),
}));

/** Every quoted event code that appears as the value of an `eventKey:` property. */
function literalEventKeys(text: string): string[] {
  const keys: string[] = [];
  const property = /eventKey:\s*([^,;{}]+)/g;
  for (const match of text.matchAll(property)) {
    for (const quoted of match[1].matchAll(/'([A-Za-z][A-Za-z0-9_.]*)'/g)) {
      // Event codes are dotted (leave.request.approved.employee) or SCREAMING_SNAKE;
      // a ternary condition such as 'approve' is neither.
      if (
        /\./.test(quoted[1]) ||
        /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$/.test(quoted[1])
      ) {
        keys.push(quoted[1]);
      }
    }
  }
  return keys;
}

const definitions = Object.entries(WORKFLOW_EVENTS) as Array<
  [string, WorkflowEventDefinition]
>;
const registeredKeys = new Set(definitions.map(([, d]) => d.eventKey));
const wiredKeys = new Set(
  definitions
    .filter(([, d]) => d.status === 'WIRED')
    .map(([, d]) => d.eventKey),
);
const producersEnqueueing = sources.filter((s) =>
  s.text.includes('enqueueWorkflowEventInTransaction('),
);

describe('workflow event registry', () => {
  it('has a unique (event code, entity type) per entry', () => {
    const pairs = new Set(
      definitions.map(([, d]) => `${d.eventKey}|${d.entityType}`),
    );
    expect(pairs.size).toBe(definitions.length);
  });

  it('knows every event code a producer announces; none is a stray string', () => {
    const strays: string[] = [];
    for (const source of sources) {
      // The notification layer carries event codes it did not originate.
      if (source.path.includes('/modules/notifications/')) continue;
      if (source.path.endsWith('workflow-registry.ts')) continue;
      for (const key of literalEventKeys(source.text)) {
        if (!registeredKeys.has(key)) strays.push(`${source.path}: ${key}`);
      }
    }
    expect(strays).toEqual([]);
  });

  it('every WIRED event has a producer that enqueues it in its own transaction', () => {
    const problems: string[] = [];
    for (const [id, definition] of definitions) {
      if (definition.status !== 'WIRED') continue;
      const producer = sources.find((s) => s.path === definition.producer);
      if (!producer) {
        problems.push(`${id}: producer ${definition.producer} does not exist`);
        continue;
      }
      if (!producer.text.includes('enqueueWorkflowEventInTransaction(')) {
        problems.push(`${id}: ${definition.producer} never enqueues in a tx`);
      }
      if (!producer.text.includes(`'${id}'`)) {
        problems.push(`${id}: ${definition.producer} never builds this event`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('every producer that enqueues in a transaction builds events from the registry, not strings', () => {
    const problems: string[] = [];
    for (const producer of producersEnqueueing) {
      if (producer.path.includes('/modules/notifications/')) continue;
      if (!producer.text.includes('buildWiredWorkflowEvent(')) {
        problems.push(`${producer.path} does not use buildWiredWorkflowEvent`);
      }
      // A file may still announce PENDING events with a spelled-out code.
      for (const key of literalEventKeys(producer.text)) {
        if (wiredKeys.has(key)) {
          problems.push(`${producer.path} spells the event code ${key}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('every enqueuing producer is the registered producer of a WIRED event', () => {
    const wiredProducers = new Set(
      definitions
        .filter(([, d]) => d.status === 'WIRED')
        .map(([, d]) => d.producer),
    );
    const unregistered = producersEnqueueing
      .map((s) => s.path)
      .filter((path) => !path.includes('/modules/notifications/'))
      .filter((path) => !wiredProducers.has(path));
    expect(unregistered).toEqual([]);
  });

  it('every PENDING event says why and still has a live emitter', () => {
    const problems: string[] = [];
    for (const [id, definition] of definitions) {
      if (definition.status !== 'PENDING') continue;
      if (!definition.pendingReason?.trim()) problems.push(`${id}: no reason`);
      const producer = sources.find((s) => s.path === definition.producer);
      if (
        !producer ||
        !literalEventKeys(producer.text).includes(definition.eventKey)
      ) {
        problems.push(
          `${id}: ${definition.producer} no longer emits ${definition.eventKey}`,
        );
      }
    }
    expect(problems).toEqual([]);
  });

  it('a WIRED event is never also announced with a spelled-out code by its producer', () => {
    const problems: string[] = [];
    for (const [id, definition] of definitions) {
      if (definition.status !== 'WIRED') continue;
      const producer = sources.find((s) => s.path === definition.producer);
      if (
        producer &&
        literalEventKeys(producer.text).includes(definition.eventKey)
      ) {
        problems.push(id);
      }
    }
    expect(problems).toEqual([]);
  });
});

describe('workflow event builder', () => {
  it('fills the event code, module and entity type from the registry', () => {
    const event = buildWiredWorkflowEvent('LOAN_SETTLED', {
      tenantId: 't1',
      actorUserId: 'u1',
      relatedEntityId: 'loan-1',
      transitionId: workflowTransitionId('settled', 'loan-1'),
    });
    expect(event).toMatchObject({
      eventKey: 'LOAN_SETTLED',
      moduleKey: 'loan',
      relatedEntityType: 'loanRequest',
      transitionId: 'settled:loan-1',
    });
  });

  it('identifies a transition by a Date as its instant', () => {
    expect(workflowTransitionId('approve', new Date(1700000000000))).toBe(
      'approve:1700000000000',
    );
  });
});

describe('workflow action registry', () => {
  it('describes every action type the schema defines and nothing else', () => {
    expect(Object.keys(WORKFLOW_ACTION_REGISTRY).sort()).toEqual(
      Object.values(WorkflowActionType).sort(),
    );
  });

  it('refuses an unregistered action type', () => {
    expect(isRegisteredWorkflowAction('SEND_EMAIL')).toBe(true);
    expect(isRegisteredWorkflowAction('RUN_SCRIPT')).toBe(false);
    expect(isRegisteredWorkflowAction(undefined)).toBe(false);
    expect(isRegisteredWorkflowAction('toString')).toBe(false);
  });

  it('never allows a message-sending action inside the originating transaction', () => {
    for (const definition of Object.values(WORKFLOW_ACTION_REGISTRY)) {
      if (definition.sendsMessages) {
        expect(definition.transactionSafe).toBe(false);
      }
    }
  });
});

describe('workflow authoring refuses unregistered actions', () => {
  it('rejects an action type that has no registry entry', () => {
    const buildActions = (
      WorkflowsService.prototype as unknown as {
        buildActions: (actions: Array<{ type: string }>) => unknown;
      }
    ).buildActions;

    expect(() => {
      buildActions.call({}, [{ type: 'RUN_SCRIPT' }]);
    }).toThrow(/not a registered workflow action/);
  });
});

describe('workflow event codes are a public contract', () => {
  // Workflows authored by tenants are keyed on these codes. Renaming one orphans
  // every workflow built against it, so a change here must be deliberate.
  it('pins the event codes of the WIRED events', () => {
    const wired = Object.values(WORKFLOW_EVENTS)
      .filter((definition) => definition.status === 'WIRED')
      .map((definition) => definition.eventKey)
      .sort();
    expect(wired).toEqual(
      [
        'CLAIM_APPROVAL_REQUESTED',
        'CLAIM_APPROVED',
        'CLAIM_REJECTED',
        'LOAN_APPROVAL_REQUESTED',
        'LOAN_APPROVED',
        'LOAN_REJECTED',
        'LOAN_SETTLED',
        'TIMESHEET_APPROVAL_REQUEST',
        'TIMESHEET_PAYROLL_EXPORTED',
        'TIMESHEET_REJECTED',
        'TIMESHEET_REJECTED',
        'TIMESHEET_REOPENED',
        'attendance.correction.approved.employee',
        'attendance.correction.cancelled.approver',
        'attendance.correction.rejected.employee',
        'certification.expiry.reminder',
        'announcement.published',
        'survey.opened',
        'survey.reminder',
        'service.case.submitted',
        'service.case.updated',
        'service.case.escalated',
        'policy.acknowledgement.requested',
        'policy.acknowledgement.reminder',
        'attendance.correction.submitted.approver',
        'employee.document.uploaded.hr',
        'employee.onboarding.task.assigned',
        'leave.request.approved.employee',
        'leave.request.rejected.employee',
        'leave.request.submitted.approver',
        'recruitment.application.stage.changed',
        'training.assignment.reminder',
        'work.asset.return.requested',
        'clearance.completed',
        'work.asset.warranty.expiring',
        'work.asset.maintenance.due',
        'work.asset.report.filed',
        'access.request.submitted',
        'access.request.approved',
        'access.request.rejected',
        'access.request.provisioned',
        'access.request.revoked',
      ].sort(),
    );
  });
});
