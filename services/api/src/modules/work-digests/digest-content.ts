import { createHash } from 'node:crypto';

/*
 * DP-MASTER WP-29.S1. The shape of a digest and the pure rules that build it.
 *
 * A builder receives plain FACTS that the service has already read under the
 * subscriber's own scope (so nothing in here can widen what they may see), and
 * returns the content. It does no I/O. Every item that names a record carries the
 * record's id and kind so the UI can drill through; the UI, not this file, decides
 * the link, so a customer report never carries an internal URL.
 *
 * Private material is excluded by construction: items have a short label and a
 * status, never a free-text body. There is no field for evidence text, a rate, a
 * daily-update body or meeting notes, so a builder cannot emit one by accident.
 */
export const DIGEST_AUDIENCES = [
  'EXECUTIVE',
  'MANAGER',
  'PROJECT',
  'CUSTOMER',
] as const;
export type DigestAudienceName = (typeof DIGEST_AUDIENCES)[number];

export type DigestRefKind =
  | 'DECISION'
  | 'BLOCKER'
  | 'WORK_ITEM'
  | 'MILESTONE'
  | 'PROJECT'
  | 'EMPLOYEE';

export type DigestItem = {
  kind: DigestRefKind;
  /** Source record id; null on a customer report, which carries no internal ids. */
  id: string | null;
  label: string;
  status?: string | null;
  detail?: string | null;
  /** True when this item is an exception: overdue, escalated, or missing. */
  exception?: boolean;
};

export type DigestSection = {
  key: string;
  title: string;
  /** How many exist, which can exceed the items shown. */
  total: number;
  items: DigestItem[];
};

export type DigestMetric = {
  key: string;
  label: string;
  /** Null with a reason is "unavailable", never zero. */
  value: number | null;
  unit?: 'count' | 'percent' | 'minutes';
  unavailableReason?: string | null;
};

export type DigestContent = {
  version: 1;
  audience: DigestAudienceName;
  title: string;
  period: { key: string; start: string; end: string };
  metrics: DigestMetric[];
  sections: DigestSection[];
  exceptionCount: number;
  /** True when a source list hit its cap, so counts may be understated. */
  truncated: boolean;
};

export const MAX_ITEMS_PER_SECTION = 10;

/** Reason a run was held back without being sent. */
export const SUPPRESSION_REASONS = ['NO_EXCEPTIONS', 'UNCHANGED'] as const;
export type SuppressionReason = (typeof SUPPRESSION_REASONS)[number];

type Period = { key: string; start: Date; end: Date };

function toPeriod(period: Period) {
  return {
    key: period.key,
    start: period.start.toISOString(),
    end: period.end.toISOString(),
  };
}

function section(
  key: string,
  title: string,
  items: DigestItem[],
  total = items.length,
): DigestSection {
  // Exceptions first, so the cap can never hide the one thing an exception-only
  // digest exists to report.
  const ordered = [
    ...items.filter((i) => i.exception),
    ...items.filter((i) => !i.exception),
  ];
  return {
    key,
    title,
    total,
    items: ordered.slice(0, MAX_ITEMS_PER_SECTION),
  };
}

function finish(base: Omit<DigestContent, 'exceptionCount'>): DigestContent {
  const exceptionCount = base.sections.reduce(
    (sum, s) => sum + s.items.filter((i) => i.exception).length,
    0,
  );
  return { ...base, exceptionCount };
}

/* ------------------------------------------------------------------ facts */

export type DecisionFact = {
  id: string;
  title: string;
  status: 'PROPOSED' | 'DECIDED' | 'SUPERSEDED' | 'REVERSED';
  ownerName: string | null;
  decidedAt: Date | null;
  reversedAt: Date | null;
  updatedAt: Date;
  hasOpenActions: boolean;
};

export type BlockerFact = {
  id: string;
  workItemId: string;
  workItemTitle: string;
  category: string;
  escalationLevel: number;
  overdue: boolean;
  ownerName: string | null;
};

export type WorkItemFact = {
  id: string;
  title: string;
  status: string;
  ownerName: string | null;
  dueAt: Date | null;
};

export type MilestoneFact = {
  id: string;
  title: string;
  status: string;
  dueAt: Date | null;
  tasks: number;
  done: number;
  overdue: boolean;
};

export type UtilizationFact = {
  capacityMinutes: number;
  recognisedMinutes: number;
  blockedMinutes: number;
  people: number;
  truncated: boolean;
} | null;

/* -------------------------------------------------------------- builders */

/** Open = still to be decided, or decided with actions that are not finished. */
const isOpenDecision = (d: DecisionFact) =>
  d.status === 'PROPOSED' || (d.status === 'DECIDED' && d.hasOpenActions);

const inWindow = (at: Date | null, period: Period) =>
  !!at && at >= period.start && at < period.end;

export type ExecutiveFacts = {
  decisions: DecisionFact[];
  blockers: BlockerFact[];
  utilization: UtilizationFact;
  overdueMilestones: MilestoneFact[];
  truncated: boolean;
};

export function buildExecutiveDigest(
  period: Period,
  facts: ExecutiveFacts,
): DigestContent {
  const made = facts.decisions.filter(
    (d) => d.status === 'DECIDED' && inWindow(d.decidedAt, period),
  );
  const superseded = facts.decisions.filter(
    (d) => d.status === 'SUPERSEDED' && inWindow(d.updatedAt, period),
  );
  const reversed = facts.decisions.filter(
    (d) => d.status === 'REVERSED' && inWindow(d.reversedAt, period),
  );
  const open = facts.decisions.filter(isOpenDecision);
  const decisionItem = (d: DecisionFact, exception = false): DigestItem => ({
    kind: 'DECISION',
    id: d.id,
    label: d.title,
    status: d.status,
    detail: d.ownerName ? `Owner ${d.ownerName}` : 'No owner',
    exception,
  });

  const byCategory = new Map<string, number>();
  for (const b of facts.blockers) {
    byCategory.set(b.category, (byCategory.get(b.category) ?? 0) + 1);
  }
  const escalated = facts.blockers.filter(
    (b) => b.escalationLevel > 0 || b.overdue,
  );
  const blockerItem = (b: BlockerFact): DigestItem => ({
    kind: 'BLOCKER',
    id: b.id,
    label: b.workItemTitle,
    status: b.category,
    detail: `Escalation level ${b.escalationLevel}${b.overdue ? ', overdue' : ''}`,
    exception: true,
  });

  const u = facts.utilization;
  const utilization: DigestMetric =
    u && u.capacityMinutes > 0
      ? {
          key: 'utilization',
          label: 'Utilization',
          value: Math.round((u.recognisedMinutes / u.capacityMinutes) * 100),
          unit: 'percent',
        }
      : {
          key: 'utilization',
          label: 'Utilization',
          value: null,
          unit: 'percent',
          unavailableReason: u ? 'UNAVAILABLE_NO_CAPACITY' : 'UNAVAILABLE',
        };

  return finish({
    version: 1,
    audience: 'EXECUTIVE',
    title: 'Executive digest',
    period: toPeriod(period),
    metrics: [
      {
        key: 'decisions-made',
        label: 'Decisions made',
        value: made.length,
        unit: 'count',
      },
      {
        key: 'decisions-open',
        label: 'Open decisions',
        value: open.length,
        unit: 'count',
      },
      {
        key: 'blockers-open',
        label: 'Open blockers',
        value: facts.blockers.length,
        unit: 'count',
      },
      utilization,
    ],
    sections: [
      section(
        'decisions-made',
        'Decisions made',
        made.map((d) => decisionItem(d)),
      ),
      section(
        'decisions-superseded',
        'Decisions superseded',
        superseded.map((d) => decisionItem(d)),
      ),
      section(
        'decisions-reversed',
        'Decisions reversed',
        reversed.map((d) => decisionItem(d, true)),
      ),
      section(
        'decisions-open',
        'Open decisions',
        open.map((d) => decisionItem(d, !d.ownerName)),
      ),
      {
        key: 'risks-by-category',
        title: 'Risks by category',
        total: facts.blockers.length,
        items: [...byCategory.entries()]
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          .map(([category, count]) => ({
            kind: 'BLOCKER' as const,
            id: null,
            label: category,
            detail: String(count),
          })),
      },
      section(
        'risks-escalated',
        'Escalated or overdue blockers',
        escalated.map(blockerItem),
      ),
      section(
        'milestones-overdue',
        'Overdue milestones',
        facts.overdueMilestones.map((m) => ({
          kind: 'MILESTONE' as const,
          id: m.id,
          label: m.title,
          status: m.status,
          detail: m.dueAt ? `Due ${m.dueAt.toISOString().slice(0, 10)}` : null,
          exception: true,
        })),
      ),
    ],
    truncated: facts.truncated || !!u?.truncated,
  });
}

export type ManagerFacts = {
  blockers: BlockerFact[];
  missingUpdates: Array<{ employeeId: string; name: string }>;
  overdueItems: WorkItemFact[];
  truncated: boolean;
};

export function buildManagerDigest(
  period: Period,
  facts: ManagerFacts,
): DigestContent {
  return finish({
    version: 1,
    audience: 'MANAGER',
    title: 'Team digest',
    period: toPeriod(period),
    metrics: [
      {
        key: 'blockers-open',
        label: 'Open blockers',
        value: facts.blockers.length,
        unit: 'count',
      },
      {
        key: 'updates-missing',
        label: 'Missing daily updates',
        value: facts.missingUpdates.length,
        unit: 'count',
      },
      {
        key: 'items-overdue',
        label: 'Overdue items',
        value: facts.overdueItems.length,
        unit: 'count',
      },
    ],
    sections: [
      section(
        'blockers',
        'Team blockers',
        facts.blockers.map((b) => ({
          kind: 'BLOCKER' as const,
          id: b.id,
          label: b.workItemTitle,
          status: b.category,
          detail: b.ownerName ? `Waiting on ${b.ownerName}` : null,
          exception: b.overdue || b.escalationLevel > 0,
        })),
      ),
      section(
        'updates-missing',
        'Missing daily updates',
        facts.missingUpdates.map((p) => ({
          kind: 'EMPLOYEE' as const,
          id: p.employeeId,
          label: p.name,
          exception: true,
        })),
      ),
      section(
        'items-overdue',
        'Overdue items',
        facts.overdueItems.map((i) => ({
          kind: 'WORK_ITEM' as const,
          id: i.id,
          label: i.title,
          status: i.status,
          detail: i.ownerName,
          exception: true,
        })),
      ),
    ],
    truncated: facts.truncated,
  });
}

export type ProjectFacts = {
  projectId: string;
  projectName: string;
  milestones: MilestoneFact[];
  overdueTasks: number;
  blockedTasks: number;
  percentDone: number | null;
  decisions: DecisionFact[];
  blockers: BlockerFact[];
  truncated: boolean;
};

export function buildProjectDigest(
  period: Period,
  facts: ProjectFacts,
): DigestContent {
  const decided = facts.decisions.filter(
    (d) => d.status === 'DECIDED' && inWindow(d.decidedAt, period),
  );
  const open = facts.decisions.filter(isOpenDecision);
  return finish({
    version: 1,
    audience: 'PROJECT',
    title: `Delivery digest: ${facts.projectName}`,
    period: toPeriod(period),
    metrics: [
      {
        key: 'percent-done',
        label: 'Done',
        value: facts.percentDone,
        unit: 'percent',
        unavailableReason: facts.percentDone === null ? 'NO_TASKS' : null,
      },
      {
        key: 'tasks-overdue',
        label: 'Overdue tasks',
        value: facts.overdueTasks,
        unit: 'count',
      },
      {
        key: 'tasks-blocked',
        label: 'Blocked tasks',
        value: facts.blockedTasks,
        unit: 'count',
      },
    ],
    sections: [
      section(
        'milestones',
        'Milestones',
        facts.milestones.map((m) => ({
          kind: 'MILESTONE' as const,
          id: m.id,
          label: m.title,
          status: m.status,
          detail: `${m.done} of ${m.tasks} tasks done`,
          exception: m.overdue,
        })),
      ),
      section(
        'blockers',
        'Blockers',
        facts.blockers.map((b) => ({
          kind: 'BLOCKER' as const,
          id: b.id,
          label: b.workItemTitle,
          status: b.category,
          exception: b.overdue || b.escalationLevel > 0,
        })),
      ),
      section(
        'decisions-made',
        'Decisions made',
        decided.map((d) => ({
          kind: 'DECISION' as const,
          id: d.id,
          label: d.title,
          status: d.status,
          detail: d.ownerName ? `Owner ${d.ownerName}` : null,
        })),
      ),
      section(
        'decisions-open',
        'Open decisions',
        open.map((d) => ({
          kind: 'DECISION' as const,
          id: d.id,
          label: d.title,
          status: d.status,
          detail: d.ownerName ? `Owner ${d.ownerName}` : null,
          exception: !d.ownerName,
        })),
      ),
    ],
    truncated: facts.truncated,
  });
}

export type CustomerFacts = {
  customerName: string;
  projects: Array<{
    name: string;
    milestones: Array<{
      title: string;
      status: string;
      dueAt: Date | null;
      tasks: number;
      done: number;
      overdue: boolean;
    }>;
    tasks: number;
    done: number;
  }>;
};

/**
 * The customer-facing report: AGGREGATE progress only. It carries no employee
 * name, no effort or time, no rate, no blocker and no internal id. Milestone and
 * project names are what the customer already sees on the agreement; everything
 * else is a count or a percentage.
 */
export function buildCustomerDigest(
  period: Period,
  facts: CustomerFacts,
): DigestContent {
  const tasks = facts.projects.reduce((n, p) => n + p.tasks, 0);
  const done = facts.projects.reduce((n, p) => n + p.done, 0);
  const milestones = facts.projects.flatMap((p) =>
    p.milestones.map((m) => ({ ...m, project: p.name })),
  );
  return finish({
    version: 1,
    audience: 'CUSTOMER',
    title: `Progress report: ${facts.customerName}`,
    period: toPeriod(period),
    metrics: [
      {
        key: 'percent-done',
        label: 'Done',
        value: tasks ? Math.round((done / tasks) * 100) : null,
        unit: 'percent',
        unavailableReason: tasks ? null : 'NO_TASKS',
      },
      {
        key: 'milestones-overdue',
        label: 'Milestones past due',
        value: milestones.filter((m) => m.overdue).length,
        unit: 'count',
      },
    ],
    sections: [
      section(
        'projects',
        'Projects',
        facts.projects.map((p) => ({
          kind: 'PROJECT' as const,
          id: null,
          label: p.name,
          detail: p.tasks
            ? `${Math.round((p.done / p.tasks) * 100)} percent complete`
            : 'No tasks yet',
        })),
      ),
      section(
        'milestones',
        'Milestones',
        milestones.map((m) => ({
          kind: 'MILESTONE' as const,
          id: null,
          label: `${m.project}: ${m.title}`,
          status: m.status,
          detail: `${m.tasks ? Math.round((m.done / m.tasks) * 100) : 0} percent complete${
            m.dueAt ? `, due ${m.dueAt.toISOString().slice(0, 10)}` : ''
          }`,
          exception: m.overdue,
        })),
      ),
    ],
    truncated: false,
  });
}

/* -------------------------------------------------------- hash, cadence */

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value as Record<string, unknown>)
      .sort()
      .map(
        (k) =>
          `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`,
      )
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/**
 * The digest's identity for dedup and approval. The PERIOD is deliberately not in
 * it: a day's digest that says exactly what yesterday's said is the same message,
 * and is suppressed rather than sent again. Nothing that varies by the moment of
 * generation is in it either.
 */
export function contentHash(content: DigestContent): string {
  const { period: _period, ...body } = content;
  void _period;
  return createHash('sha256').update(canonical(body)).digest('hex');
}

/** Items a digest carries, counted across sections. */
export function itemCount(content: DigestContent): number {
  return content.sections.reduce((n, s) => n + s.items.length, 0);
}

/**
 * An exception-only digest keeps ONLY the exceptions. With none it is empty and is
 * suppressed rather than sent.
 */
export function onlyExceptions(content: DigestContent): DigestContent {
  const sections = content.sections
    .map((s) => {
      const items = s.items.filter((i) => i.exception);
      return { ...s, items, total: Math.min(s.total, items.length) };
    })
    .filter((s) => s.items.length > 0);
  return { ...content, sections };
}

export function shapeForCadence(
  content: DigestContent,
  cadence: string,
): DigestContent {
  return cadence === 'EXCEPTION_ONLY' ? onlyExceptions(content) : content;
}

/**
 * Decide whether a built digest is sent. Pure so the rules are tested directly.
 *  - an exception-only digest with no exceptions is not sent;
 *  - a digest identical to the last one DELIVERED to this subscription is not sent.
 */
export function suppressionFor(input: {
  cadence: string;
  content: DigestContent;
  hash: string;
  previousDeliveredHash: string | null;
}): SuppressionReason | null {
  if (
    input.cadence === 'EXCEPTION_ONLY' &&
    input.content.exceptionCount === 0
  ) {
    return 'NO_EXCEPTIONS';
  }
  if (
    input.previousDeliveredHash !== null &&
    input.previousDeliveredHash === input.hash
  ) {
    return 'UNCHANGED';
  }
  return null;
}

/** One line for a notification or an email, never the full body. */
export function summaryLine(content: DigestContent): string {
  const parts = content.metrics
    .filter((m) => m.value !== null)
    .map((m) => `${m.label}: ${m.value}${m.unit === 'percent' ? '%' : ''}`);
  if (content.exceptionCount > 0) {
    parts.push(`Exceptions: ${content.exceptionCount}`);
  }
  return parts.join(' | ') || content.title;
}
