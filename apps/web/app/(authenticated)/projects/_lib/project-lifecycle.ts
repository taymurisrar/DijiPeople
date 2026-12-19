/*
 * DP-MASTER WP-06.S4. The pure rules behind project templates, the WBS tree and
 * project closure in the web app: shaping drafts into the exact bodies the API
 * accepts (an unknown field is a 400), the keyboard model of the WBS tree and the
 * wording of status and blocking. No I/O; the API stays the authority on every
 * limit, permission and figure, and these checks only save a round trip.
 */

export const TEMPLATE_LIMITS = {
  phases: 30,
  tasksPerPhase: 100,
  totalTasks: 300,
  titleLength: 200,
} as const;

// ---------------------------------------------------------------------------
// Template drafts
// ---------------------------------------------------------------------------

export type TemplateTaskDraft = {
  /** Local identity inside the editor; never sent to the API. */
  uid: string;
  title: string;
  estimateMinutes: number | null;
  /** uids of the tasks this one waits for. */
  dependsOn: string[];
};
export type TemplatePhaseDraft = {
  uid: string;
  name: string;
  offsetDays: number | null;
  tasks: TemplateTaskDraft[];
};
export type TemplateDraft = { phases: TemplatePhaseDraft[] };

export type TemplateDefinitionBody = {
  phases: Array<{
    name: string;
    offsetDays?: number;
    tasks: Array<{
      title: string;
      estimateMinutes?: number;
      dependsOn?: number[];
    }>;
  }>;
};

export type ProjectTemplate = {
  id: string;
  key: string;
  name: string;
  definition: TemplateDefinitionBody;
  isActive: boolean;
  updatedAt: string;
  /** The server's answer: false for a template the caller may not change. */
  canEdit?: boolean;
};

let counter = 0;
export function nextUid(prefix: string) {
  counter += 1;
  return `${prefix}-${counter}`;
}

export function emptyTask(): TemplateTaskDraft {
  return { uid: nextUid("t"), title: "", estimateMinutes: null, dependsOn: [] };
}
export function emptyPhase(): TemplatePhaseDraft {
  return { uid: nextUid("p"), name: "", offsetDays: null, tasks: [emptyTask()] };
}
export function emptyDraft(): TemplateDraft {
  return { phases: [emptyPhase()] };
}

/** Task uids in the flattened phase-by-phase order the API indexes them by. */
export function flatTasks(draft: TemplateDraft): TemplateTaskDraft[] {
  return draft.phases.flatMap((phase) => phase.tasks);
}

export function draftFromDefinition(def: TemplateDefinitionBody): TemplateDraft {
  const phases = def.phases.map((phase) => ({
    uid: nextUid("p"),
    name: phase.name,
    offsetDays: phase.offsetDays ?? null,
    tasks: phase.tasks.map((task) => ({
      uid: nextUid("t"),
      title: task.title,
      estimateMinutes: task.estimateMinutes ?? null,
      dependsOn: [] as string[],
    })),
  }));
  const flat = phases.flatMap((phase) => phase.tasks);
  let index = 0;
  for (const phase of def.phases) {
    for (const task of phase.tasks) {
      const target = flat[index];
      if (target) {
        target.dependsOn = (task.dependsOn ?? [])
          .map((i) => flat[i]?.uid)
          .filter((uid): uid is string => Boolean(uid));
      }
      index += 1;
    }
  }
  return { phases };
}

export function definitionFromDraft(draft: TemplateDraft): TemplateDefinitionBody {
  const indexOf = new Map(flatTasks(draft).map((task, i) => [task.uid, i]));
  return {
    phases: draft.phases.map((phase) => ({
      name: phase.name.trim(),
      ...(phase.offsetDays !== null ? { offsetDays: phase.offsetDays } : {}),
      tasks: phase.tasks.map((task) => {
        const deps = task.dependsOn
          .map((uid) => indexOf.get(uid))
          .filter((i): i is number => i !== undefined);
        return {
          title: task.title.trim(),
          ...(task.estimateMinutes !== null
            ? { estimateMinutes: task.estimateMinutes }
            : {}),
          ...(deps.length ? { dependsOn: deps } : {}),
        };
      }),
    })),
  };
}

/** Removing a task also removes every dependency pointing at it. */
export function removeTask(draft: TemplateDraft, uid: string): TemplateDraft {
  return {
    phases: draft.phases.map((phase) => ({
      ...phase,
      tasks: phase.tasks
        .filter((task) => task.uid !== uid)
        .map((task) => ({
          ...task,
          dependsOn: task.dependsOn.filter((dep) => dep !== uid),
        })),
    })),
  };
}

export function removePhase(draft: TemplateDraft, uid: string): TemplateDraft {
  const gone = new Set(
    draft.phases.find((p) => p.uid === uid)?.tasks.map((t) => t.uid) ?? [],
  );
  return {
    phases: draft.phases
      .filter((phase) => phase.uid !== uid)
      .map((phase) => ({
        ...phase,
        tasks: phase.tasks.map((task) => ({
          ...task,
          dependsOn: task.dependsOn.filter((dep) => !gone.has(dep)),
        })),
      })),
  };
}

function hasCycle(draft: TemplateDraft): boolean {
  const edges = new Map(flatTasks(draft).map((t) => [t.uid, t.dependsOn]));
  const state = new Map<string, 1 | 2>();
  const visit = (uid: string): boolean => {
    if (state.get(uid) === 1) return true;
    if (state.get(uid) === 2) return false;
    state.set(uid, 1);
    for (const next of edges.get(uid) ?? []) if (visit(next)) return true;
    state.set(uid, 2);
    return false;
  };
  return [...edges.keys()].some(visit);
}

/** The problems a draft has before it is sent; the API checks the same rules. */
export function validateDraft(draft: TemplateDraft): string[] {
  const problems: string[] = [];
  if (draft.phases.length < 1) return ["Add at least one phase."];
  if (draft.phases.length > TEMPLATE_LIMITS.phases) {
    problems.push(`A template has at most ${TEMPLATE_LIMITS.phases} phases.`);
  }
  draft.phases.forEach((phase, p) => {
    if (!phase.name.trim()) problems.push(`Phase ${p + 1} needs a name.`);
    if (phase.tasks.length > TEMPLATE_LIMITS.tasksPerPhase) {
      problems.push(
        `Phase ${p + 1} has more than ${TEMPLATE_LIMITS.tasksPerPhase} tasks.`,
      );
    }
    phase.tasks.forEach((task, t) => {
      if (!task.title.trim()) {
        problems.push(`Task ${t + 1} of phase ${p + 1} needs a title.`);
      }
      if (task.title.length > TEMPLATE_LIMITS.titleLength) {
        problems.push(`Task ${t + 1} of phase ${p + 1} has a title that is too long.`);
      }
      if (
        task.estimateMinutes !== null &&
        (!Number.isInteger(task.estimateMinutes) || task.estimateMinutes < 1)
      ) {
        problems.push(`Task ${t + 1} of phase ${p + 1} has an invalid estimate.`);
      }
      if (task.dependsOn.includes(task.uid)) {
        problems.push(`Task ${t + 1} of phase ${p + 1} cannot wait on itself.`);
      }
    });
  });
  if (flatTasks(draft).length > TEMPLATE_LIMITS.totalTasks) {
    problems.push(`A template has at most ${TEMPLATE_LIMITS.totalTasks} tasks.`);
  }
  if (!problems.length && hasCycle(draft)) {
    problems.push("The task dependencies make tasks wait on each other.");
  }
  return problems;
}

export function buildCreateTemplatePayload(input: {
  key: string;
  name: string;
  draft: TemplateDraft;
}) {
  return {
    key: input.key.trim(),
    name: input.name.trim(),
    definition: definitionFromDraft(input.draft),
  };
}

export function buildUpdateTemplatePayload(input: {
  name: string;
  draft: TemplateDraft;
}) {
  return {
    name: input.name.trim(),
    definition: definitionFromDraft(input.draft),
  };
}

/** A key the API accepts, derived from a name: lower case, digits, dot, dash. */
export function keyFromName(name: string) {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

// ---------------------------------------------------------------------------
// Apply, close, reopen
// ---------------------------------------------------------------------------

/** One key per opened dialog, so a retry of the same click can never apply twice. */
export function newRunKey() {
  const id =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `ui-${id}`;
}

export function buildApplyPayload(input: {
  templateId: string;
  runKey: string;
  startDate: string;
  ownerEmployeeId: string;
}) {
  return {
    templateId: input.templateId,
    runKey: input.runKey,
    ...(input.startDate
      ? { startDate: new Date(`${input.startDate}T00:00:00.000Z`).toISOString() }
      : {}),
    ...(input.ownerEmployeeId ? { ownerEmployeeId: input.ownerEmployeeId } : {}),
  };
}

export type OpenWorkChoice = "NONE" | "REASSIGN" | "CANCEL";

export function buildClosePayload(input: {
  reviewNote: string;
  choice: OpenWorkChoice;
  reassignTo: string;
}) {
  return {
    reviewNote: input.reviewNote.trim(),
    ...(input.choice === "REASSIGN" && input.reassignTo
      ? { reassignOpenTo: input.reassignTo }
      : {}),
    ...(input.choice === "CANCEL" ? { cancelOpen: true } : {}),
  };
}

/** Why the confirm button must stay disabled, or null when the choice is complete. */
export function closeBlocker(input: {
  openCount: number;
  reviewNote: string;
  choice: OpenWorkChoice;
  reassignTo: string;
}): string | null {
  if (!input.reviewNote.trim()) return "Enter a review note.";
  if (input.openCount > 0) {
    if (input.choice === "NONE") return "Choose what happens to the open work.";
    if (input.choice === "REASSIGN" && !input.reassignTo) {
      return "Choose who takes the open work.";
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// WBS
// ---------------------------------------------------------------------------

export type WbsNodeData = {
  id: string;
  title: string;
  status: string;
  ownerName: string | null;
  estimateMinutes: number | null;
  blockedBy: Array<{ id: string; title: string; status: string }>;
  blockedByHidden: number;
  children: WbsNodeData[];
};

export type WbsPhaseData = {
  id: string | null;
  name: string | null;
  hidden: boolean;
  status: string | null;
  dueAt: string | null;
  tasks: WbsNodeData[];
  progress: {
    total: number;
    counted: number;
    done: number;
    percent: number | null;
    estimateMinutes: number | null;
  };
  hiddenItems: number;
};

export type WbsResponse = {
  project: { id: string; name: string; status: string };
  phases: WbsPhaseData[];
  hiddenItems: number;
  truncated: boolean;
};

export function phaseTitle(phase: WbsPhaseData) {
  if (phase.name) return phase.name;
  return phase.hidden ? "Hidden phase" : "No phase";
}

/** "Blocked by A, B and 2 hidden"; null when nothing blocks the item. */
export function blockedByLabel(node: {
  blockedBy: ReadonlyArray<{ title: string }>;
  blockedByHidden: number;
}): string | null {
  const names = node.blockedBy.map((b) => b.title);
  const parts = [
    ...(names.length ? [names.join(", ")] : []),
    ...(node.blockedByHidden ? [`${node.blockedByHidden} hidden`] : []),
  ];
  return parts.length ? `Blocked by ${parts.join(" and ")}` : null;
}

export function phaseProgressLabel(progress: {
  done: number;
  counted: number;
  percent: number | null;
}) {
  return progress.percent === null
    ? "No tasks"
    : `${progress.percent}% (${progress.done} of ${progress.counted})`;
}

export type WbsRow = {
  key: string;
  kind: "phase" | "task";
  depth: number;
  expandable: boolean;
  expanded: boolean;
  parentKey: string | null;
  phase?: WbsPhaseData;
  node?: WbsNodeData;
};

export function phaseKey(phase: WbsPhaseData, index: number) {
  return `phase:${phase.id ?? `none-${index}`}`;
}

/** The rows a tree shows right now: a collapsed branch hides everything below it. */
export function visibleRows(
  phases: readonly WbsPhaseData[],
  collapsed: ReadonlySet<string>,
): WbsRow[] {
  const rows: WbsRow[] = [];
  const walk = (
    nodes: readonly WbsNodeData[],
    depth: number,
    parentKey: string,
  ) => {
    for (const node of nodes) {
      const key = `task:${node.id}`;
      const expandable = node.children.length > 0;
      const expanded = expandable && !collapsed.has(key);
      rows.push({ key, kind: "task", depth, expandable, expanded, parentKey, node });
      if (expanded) walk(node.children, depth + 1, key);
    }
  };
  phases.forEach((phase, index) => {
    const key = phaseKey(phase, index);
    const expandable = phase.tasks.length > 0;
    const expanded = expandable && !collapsed.has(key);
    rows.push({ key, kind: "phase", depth: 1, expandable, expanded, parentKey: null, phase });
    if (expanded) walk(phase.tasks, 2, key);
  });
  return rows;
}

export type TreeKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight" | "Home" | "End";

/**
 * The standard tree keyboard model: Up/Down move, Right opens or enters, Left
 * closes or goes to the parent, Home/End jump. Returns what to focus and which
 * branch to toggle, never both for one key.
 */
export function treeKeyAction(
  rows: readonly WbsRow[],
  currentKey: string,
  key: TreeKey,
): { focus?: string; toggle?: string } {
  const index = rows.findIndex((row) => row.key === currentKey);
  const row = rows[index];
  if (!row) return {};
  switch (key) {
    case "ArrowDown":
      return rows[index + 1] ? { focus: rows[index + 1]?.key } : {};
    case "ArrowUp":
      return index > 0 ? { focus: rows[index - 1]?.key } : {};
    case "Home":
      return { focus: rows[0]?.key };
    case "End":
      return { focus: rows[rows.length - 1]?.key };
    case "ArrowRight":
      if (row.expandable && !row.expanded) return { toggle: row.key };
      if (row.expandable && row.expanded && rows[index + 1]) {
        return { focus: rows[index + 1]?.key };
      }
      return {};
    case "ArrowLeft":
      if (row.expandable && row.expanded) return { toggle: row.key };
      return row.parentKey ? { focus: row.parentKey } : {};
  }
}

export const WBS_STATUS_LABELS: Record<string, string> = {
  OPEN: "Open",
  IN_PROGRESS: "In progress",
  BLOCKED: "Blocked",
  IN_REVIEW: "In review",
  DONE: "Done",
  CANCELLED: "Cancelled",
};

export function wbsStatusTone(
  status: string,
): "good" | "muted" | "neutral" | "danger" | "warning" | "info" {
  switch (status) {
    case "DONE":
      return "good";
    case "IN_PROGRESS":
      return "info";
    case "IN_REVIEW":
      return "warning";
    case "BLOCKED":
      return "danger";
    case "CANCELLED":
      return "muted";
    default:
      return "neutral";
  }
}

// ---------------------------------------------------------------------------
// Closure summary
// ---------------------------------------------------------------------------

export type ClosureSummary = {
  project: { id: string; name: string; status: string };
  closure: {
    status: "IN_REVIEW" | "CLOSED" | "REOPENED";
    reviewNote: string | null;
    openItemsAtClose: number;
    reassignedItems: number;
    closedAt: string | null;
  } | null;
  openItems: {
    count: number;
    byStatus: Record<string, number>;
    items: Array<{
      id: string;
      kind: string;
      title: string;
      status: string;
      ownerName: string | null;
    }>;
    truncated: boolean;
  };
  warnings: { openTimesheetEntries: number };
};

export function isProjectClosed(status: string | null | undefined) {
  return status === "CLOSED";
}
