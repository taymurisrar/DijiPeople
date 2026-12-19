/*
 * DP-MASTER WP-06.S4. The pure rules of project templates, the work breakdown
 * structure (WBS) and project closure. No I/O, so each rule is unit-tested
 * directly; the services only fetch rows and persist what these decide.
 */

export const TEMPLATE_LIMITS = {
  phases: 30,
  tasksPerPhase: 100,
  totalTasks: 300,
  nameLength: 200,
  titleLength: 200,
  dependsOnPerTask: 20,
  maxEstimateMinutes: 100_000,
  maxOffsetDays: 3650,
} as const;

export type TemplateTask = {
  title: string;
  estimateMinutes?: number;
  /** Global, 0-based indexes in the flattened task order (phase by phase). */
  dependsOn?: number[];
};
export type TemplatePhase = {
  name: string;
  /** Days after the apply start date at which the phase milestone falls due. */
  offsetDays?: number;
  tasks: TemplateTask[];
};
export type TemplateDefinition = { phases: TemplatePhase[] };

export class TemplateDefinitionError extends Error {
  constructor(readonly problems: string[]) {
    super(problems.join(' '));
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Checks a template definition and returns it normalised (trimmed titles, no
 * unknown keys). Every problem found is reported, not just the first, so an
 * editor can show them together. A dependency names a task by its global index
 * in phase-by-phase order and may not point at the task itself or form a cycle.
 */
export function validateTemplateDefinition(raw: unknown): TemplateDefinition {
  const problems: string[] = [];
  if (!isRecord(raw) || !Array.isArray(raw.phases)) {
    throw new TemplateDefinitionError(['The definition needs a phases list.']);
  }
  if (raw.phases.length < 1) {
    throw new TemplateDefinitionError(['A template needs at least one phase.']);
  }
  if (raw.phases.length > TEMPLATE_LIMITS.phases) {
    throw new TemplateDefinitionError([
      `A template has at most ${TEMPLATE_LIMITS.phases} phases.`,
    ]);
  }
  const phases: TemplatePhase[] = [];
  let total = 0;
  raw.phases.forEach((rawPhase: unknown, p: number) => {
    if (!isRecord(rawPhase)) {
      problems.push(`Phase ${p + 1} is not an object.`);
      return;
    }
    const name = typeof rawPhase.name === 'string' ? rawPhase.name.trim() : '';
    if (!name || name.length > TEMPLATE_LIMITS.nameLength) {
      problems.push(
        `Phase ${p + 1} needs a name of 1 to ${TEMPLATE_LIMITS.nameLength} characters.`,
      );
    }
    let offsetDays: number | undefined;
    if (rawPhase.offsetDays !== undefined && rawPhase.offsetDays !== null) {
      const value = rawPhase.offsetDays;
      if (
        typeof value !== 'number' ||
        !Number.isInteger(value) ||
        value < 0 ||
        value > TEMPLATE_LIMITS.maxOffsetDays
      ) {
        problems.push(`Phase ${p + 1} has an invalid day offset.`);
      } else {
        offsetDays = value;
      }
    }
    const rawTasks: unknown = rawPhase.tasks ?? [];
    if (!Array.isArray(rawTasks)) {
      problems.push(`Phase ${p + 1} tasks must be a list.`);
      return;
    }
    if (rawTasks.length > TEMPLATE_LIMITS.tasksPerPhase) {
      problems.push(
        `Phase ${p + 1} has more than ${TEMPLATE_LIMITS.tasksPerPhase} tasks.`,
      );
      return;
    }
    const tasks: TemplateTask[] = [];
    rawTasks.forEach((rawTask: unknown, t: number) => {
      total += 1;
      if (!isRecord(rawTask)) {
        problems.push(`Task ${t + 1} of phase ${p + 1} is not an object.`);
        return;
      }
      const title =
        typeof rawTask.title === 'string' ? rawTask.title.trim() : '';
      if (!title || title.length > TEMPLATE_LIMITS.titleLength) {
        problems.push(
          `Task ${t + 1} of phase ${p + 1} needs a title of 1 to ${TEMPLATE_LIMITS.titleLength} characters.`,
        );
      }
      const task: TemplateTask = { title };
      if (rawTask.estimateMinutes !== undefined) {
        const value = rawTask.estimateMinutes;
        if (
          typeof value !== 'number' ||
          !Number.isInteger(value) ||
          value < 1 ||
          value > TEMPLATE_LIMITS.maxEstimateMinutes
        ) {
          problems.push(
            `Task ${t + 1} of phase ${p + 1} has an invalid estimate.`,
          );
        } else {
          task.estimateMinutes = value;
        }
      }
      if (rawTask.dependsOn !== undefined) {
        const deps = rawTask.dependsOn;
        if (
          !Array.isArray(deps) ||
          deps.length > TEMPLATE_LIMITS.dependsOnPerTask ||
          deps.some((d) => typeof d !== 'number' || !Number.isInteger(d))
        ) {
          problems.push(
            `Task ${t + 1} of phase ${p + 1} has invalid dependencies.`,
          );
        } else {
          task.dependsOn = [...new Set(deps as number[])];
        }
      }
      tasks.push(task);
    });
    phases.push({
      name,
      ...(offsetDays !== undefined ? { offsetDays } : {}),
      tasks,
    });
  });
  if (total > TEMPLATE_LIMITS.totalTasks) {
    problems.push(
      `A template has at most ${TEMPLATE_LIMITS.totalTasks} tasks.`,
    );
  }
  if (problems.length) throw new TemplateDefinitionError(problems);

  // Dependencies are checked once every task has a place in the flat order.
  const flat = phases.flatMap((phase) => phase.tasks);
  const edges = new Map<number, number[]>();
  flat.forEach((task, index) => {
    for (const dep of task.dependsOn ?? []) {
      if (dep < 0 || dep >= flat.length) {
        problems.push(
          `Task ${index + 1} depends on task ${dep + 1}, which does not exist.`,
        );
      } else if (dep === index) {
        problems.push(`Task ${index + 1} cannot depend on itself.`);
      }
    }
    edges.set(
      index,
      (task.dependsOn ?? []).filter((d) => d >= 0 && d < flat.length),
    );
  });
  if (problems.length) throw new TemplateDefinitionError(problems);
  if (hasCycle(edges, flat.length)) {
    throw new TemplateDefinitionError([
      'The task dependencies make tasks wait on each other.',
    ]);
  }
  return { phases };
}

/** Iterative three-colour DFS over an index graph. */
export function hasCycle(
  edges: ReadonlyMap<number, readonly number[]>,
  size: number,
): boolean {
  const state = new Array<0 | 1 | 2>(size).fill(0);
  for (let start = 0; start < size; start += 1) {
    if (state[start] !== 0) continue;
    const stack: Array<{ node: number; next: number }> = [
      { node: start, next: 0 },
    ];
    state[start] = 1;
    while (stack.length) {
      const frame = stack[stack.length - 1] as { node: number; next: number };
      const out = edges.get(frame.node) ?? [];
      if (frame.next >= out.length) {
        state[frame.node] = 2;
        stack.pop();
        continue;
      }
      const target = out[frame.next];
      frame.next += 1;
      if (state[target] === 1) return true;
      if (state[target] === 0) {
        state[target] = 1;
        stack.push({ node: target, next: 0 });
      }
    }
  }
  return false;
}

/** Marker stored on every item an apply creates, so a retry can be recognised. */
export const TEMPLATE_EXTERNAL_SYSTEM = 'project-template';

export function templateRunPrefix(
  projectId: string,
  templateId: string,
  runKey: string,
) {
  return `${projectId}:${templateId}:${runKey}:`;
}

export function phaseRef(phaseIndex: number) {
  return `p${phaseIndex}`;
}
export function taskRef(phaseIndex: number, taskIndex: number) {
  return `p${phaseIndex}.t${taskIndex}`;
}

// ---------------------------------------------------------------------------
// WBS
// ---------------------------------------------------------------------------

const TERMINAL = new Set(['DONE', 'CANCELLED']);

export type WbsItemInput = {
  id: string;
  kind: string;
  title: string;
  status: string;
  ownerEmployeeId: string | null;
  ownerName: string | null;
  parentId: string | null;
  milestoneId: string | null;
  dueAt: Date | null;
  estimateMinutes: number | null;
};

export type WbsNode = {
  id: string;
  title: string;
  status: string;
  ownerEmployeeId: string | null;
  ownerName: string | null;
  dueAt: Date | null;
  estimateMinutes: number | null;
  /** Prerequisites that are not finished and that the caller may see. */
  blockedBy: Array<{ id: string; title: string; status: string }>;
  /** Unfinished prerequisites the caller may not see: counted, never named. */
  blockedByHidden: number;
  children: WbsNode[];
};

export type WbsPhase = {
  id: string | null;
  /** null for a phase the caller may not see, or for work with no phase. */
  name: string | null;
  hidden: boolean;
  status: string | null;
  dueAt: Date | null;
  tasks: WbsNode[];
  progress: {
    total: number;
    counted: number;
    done: number;
    percent: number | null;
    estimateMinutes: number | null;
  };
  /** Work in this phase the caller may not see. */
  hiddenItems: number;
};

/**
 * Builds phases -> tasks -> subtasks from the items a caller may see. Progress
 * is computed over those visible items only; cancelled work is left out of the
 * denominator, and null (not 0) means there is nothing to measure.
 */
export function buildWbs(input: {
  items: readonly WbsItemInput[];
  dependencies: ReadonlyArray<{ workItemId: string; dependsOnId: string }>;
  /** Visible status by id for the prerequisites that were loaded. */
  prerequisites: ReadonlyMap<string, { title: string; status: string }>;
  /** Hidden item counts per milestone id (key '' for work without a phase). */
  hiddenByPhase: ReadonlyMap<string, number>;
}): WbsPhase[] {
  const milestones = input.items.filter((item) => item.kind === 'MILESTONE');
  const work = input.items.filter((item) => item.kind !== 'MILESTONE');
  const visibleIds = new Set(input.items.map((item) => item.id));

  const depsOf = new Map<string, string[]>();
  for (const edge of input.dependencies) {
    depsOf.set(edge.workItemId, [
      ...(depsOf.get(edge.workItemId) ?? []),
      edge.dependsOnId,
    ]);
  }
  const toNode = (item: WbsItemInput): WbsNode => {
    const blockedBy: WbsNode['blockedBy'] = [];
    let blockedByHidden = 0;
    for (const prerequisiteId of depsOf.get(item.id) ?? []) {
      const prerequisite = input.prerequisites.get(prerequisiteId);
      if (prerequisite && TERMINAL.has(prerequisite.status)) continue;
      if (prerequisite && visibleIds.has(prerequisiteId)) {
        blockedBy.push({
          id: prerequisiteId,
          title: prerequisite.title,
          status: prerequisite.status,
        });
      } else {
        blockedByHidden += 1;
      }
    }
    return {
      id: item.id,
      title: item.title,
      status: item.status,
      ownerEmployeeId: item.ownerEmployeeId,
      ownerName: item.ownerName,
      dueAt: item.dueAt,
      estimateMinutes: item.estimateMinutes,
      blockedBy,
      blockedByHidden,
      children: [],
    };
  };

  const nodes = new Map(work.map((item) => [item.id, toNode(item)]));
  const roots = new Map<string, WbsNode[]>();
  for (const item of work) {
    const node = nodes.get(item.id) as WbsNode;
    const parent = item.parentId ? nodes.get(item.parentId) : undefined;
    if (parent) {
      parent.children.push(node);
    } else {
      const key = item.milestoneId ?? '';
      roots.set(key, [...(roots.get(key) ?? []), node]);
    }
  }

  const progressOf = (members: readonly WbsItemInput[]) => {
    const live = members.filter((item) => item.status !== 'CANCELLED');
    const done = live.filter((item) => item.status === 'DONE').length;
    const estimates = members
      .map((item) => item.estimateMinutes)
      .filter((v): v is number => typeof v === 'number');
    return {
      total: members.length,
      counted: live.length,
      done,
      percent: live.length ? Math.round((done / live.length) * 100) : null,
      estimateMinutes: estimates.length
        ? estimates.reduce((a, b) => a + b, 0)
        : null,
    };
  };
  const membersOf = (milestoneId: string) =>
    work.filter((item) => (item.milestoneId ?? '') === milestoneId);

  const phases: WbsPhase[] = [];
  const known = new Set<string>();
  for (const milestone of milestones) {
    known.add(milestone.id);
    phases.push({
      id: milestone.id,
      name: milestone.title,
      hidden: false,
      status: milestone.status,
      dueAt: milestone.dueAt,
      tasks: roots.get(milestone.id) ?? [],
      progress: progressOf(membersOf(milestone.id)),
      hiddenItems: input.hiddenByPhase.get(milestone.id) ?? 0,
    });
  }
  // Work under a phase the caller cannot see keeps its place, unnamed.
  for (const key of roots.keys()) {
    if (key === '' || known.has(key)) continue;
    phases.push({
      id: key,
      name: null,
      hidden: true,
      status: null,
      dueAt: null,
      tasks: roots.get(key) ?? [],
      progress: progressOf(membersOf(key)),
      hiddenItems: input.hiddenByPhase.get(key) ?? 0,
    });
  }
  const loose = roots.get('') ?? [];
  const looseHidden = input.hiddenByPhase.get('') ?? 0;
  if (loose.length || looseHidden) {
    phases.push({
      id: null,
      name: null,
      hidden: false,
      status: null,
      dueAt: null,
      tasks: loose,
      progress: progressOf(membersOf('')),
      hiddenItems: looseHidden,
    });
  }
  phases.sort((a, b) => {
    const left = a.dueAt?.getTime() ?? Infinity;
    const right = b.dueAt?.getTime() ?? Infinity;
    return left - right;
  });
  return phases;
}

// ---------------------------------------------------------------------------
// Closure
// ---------------------------------------------------------------------------

export type ClosureChoice =
  | { mode: 'NONE' }
  | { mode: 'REASSIGN'; employeeId: string }
  | { mode: 'CANCEL' };

/** reassignOpenTo and cancelOpen are alternatives; giving both is a mistake. */
export function closureChoice(input: {
  reassignOpenTo?: string | null;
  cancelOpen?: boolean | null;
}): ClosureChoice | 'CONFLICT' {
  if (input.reassignOpenTo && input.cancelOpen) return 'CONFLICT';
  if (input.reassignOpenTo)
    return { mode: 'REASSIGN', employeeId: input.reassignOpenTo };
  if (input.cancelOpen) return { mode: 'CANCEL' };
  return { mode: 'NONE' };
}

/**
 * Whether a closure may move from `from` to `to`. A project with no closure
 * record counts as `NONE`; the table is the only place the lifecycle lives.
 */
export const CLOSURE_TRANSITIONS: Record<
  'NONE' | 'IN_REVIEW' | 'CLOSED' | 'REOPENED',
  readonly ('IN_REVIEW' | 'CLOSED' | 'REOPENED')[]
> = {
  NONE: ['IN_REVIEW', 'CLOSED'],
  IN_REVIEW: ['IN_REVIEW', 'CLOSED'],
  CLOSED: ['REOPENED'],
  REOPENED: ['IN_REVIEW', 'CLOSED'],
};

export function canMoveClosure(
  from: keyof typeof CLOSURE_TRANSITIONS,
  to: 'IN_REVIEW' | 'CLOSED' | 'REOPENED',
) {
  return CLOSURE_TRANSITIONS[from].includes(to);
}
