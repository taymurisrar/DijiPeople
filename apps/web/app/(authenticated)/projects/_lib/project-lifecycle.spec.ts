import {
  blockedByLabel,
  buildApplyPayload,
  buildClosePayload,
  closeBlocker,
  definitionFromDraft,
  draftFromDefinition,
  emptyDraft,
  keyFromName,
  phaseProgressLabel,
  removePhase,
  removeTask,
  treeKeyAction,
  validateDraft,
  visibleRows,
  type TemplateDraft,
  type WbsNodeData,
  type WbsPhaseData,
} from "./project-lifecycle";

const definition = {
  phases: [
    {
      name: "Plan",
      offsetDays: 7,
      tasks: [
        { title: "Scope", estimateMinutes: 60 },
        { title: "Budget", dependsOn: [0] },
      ],
    },
    { name: "Build", tasks: [{ title: "Implement", dependsOn: [0, 1] }] },
  ],
};

describe("template drafts", () => {
  it("round-trips a definition through the editor draft", () => {
    const draft = draftFromDefinition(definition);
    expect(draft.phases[1]?.tasks[0]?.dependsOn).toHaveLength(2);
    expect(definitionFromDraft(draft)).toEqual(definition);
  });

  it("removing a task or phase drops the dependencies on it and re-indexes the rest", () => {
    const draft = draftFromDefinition(definition);
    const scope = draft.phases[0]?.tasks[0]?.uid as string;
    const without = removeTask(draft, scope);
    expect(definitionFromDraft(without).phases[1]?.tasks[0]?.dependsOn).toEqual([0]);
    const noPlan = removePhase(draft, draft.phases[0]?.uid as string);
    expect(definitionFromDraft(noPlan).phases).toHaveLength(1);
    expect(definitionFromDraft(noPlan).phases[0]?.tasks[0]).toEqual({
      title: "Implement",
    });
  });

  it("reports missing names and titles, self waits and cycles before sending", () => {
    expect(validateDraft(emptyDraft())).toEqual([
      "Phase 1 needs a name.",
      "Task 1 of phase 1 needs a title.",
    ]);
    const draft = draftFromDefinition(definition);
    expect(validateDraft(draft)).toEqual([]);
    const a = draft.phases[0]?.tasks[0];
    const b = draft.phases[0]?.tasks[1];
    if (!a || !b) throw new Error("fixture");
    const cyclic: TemplateDraft = {
      phases: [
        {
          ...(draft.phases[0] as TemplateDraft["phases"][number]),
          tasks: [{ ...a, dependsOn: [b.uid] }, b],
        },
      ],
    };
    expect(validateDraft(cyclic)).toEqual([
      "The task dependencies make tasks wait on each other.",
    ]);
    const self: TemplateDraft = {
      phases: [
        {
          ...(draft.phases[0] as TemplateDraft["phases"][number]),
          tasks: [{ ...a, dependsOn: [a.uid] }],
        },
      ],
    };
    expect(validateDraft(self)).toEqual(["Task 1 of phase 1 cannot wait on itself."]);
  });

  it("derives a key the API accepts", () => {
    expect(keyFromName("  Website Launch (v2)! ")).toBe("website-launch-v2");
  });
});

describe("apply and close payloads", () => {
  it("sends only what the API accepts", () => {
    expect(
      buildApplyPayload({
        templateId: "t",
        runKey: "ui-abc",
        startDate: "2030-01-05",
        ownerEmployeeId: "",
      }),
    ).toEqual({
      templateId: "t",
      runKey: "ui-abc",
      startDate: "2030-01-05T00:00:00.000Z",
    });
    expect(
      buildClosePayload({ reviewNote: " done ", choice: "REASSIGN", reassignTo: "e1" }),
    ).toEqual({ reviewNote: "done", reassignOpenTo: "e1" });
    expect(
      buildClosePayload({ reviewNote: "x", choice: "CANCEL", reassignTo: "e1" }),
    ).toEqual({ reviewNote: "x", cancelOpen: true });
    expect(buildClosePayload({ reviewNote: "x", choice: "NONE", reassignTo: "" })).toEqual({
      reviewNote: "x",
    });
  });

  it("keeps confirm disabled until the open work has an explicit fate", () => {
    const base = { openCount: 3, reviewNote: "ok", choice: "NONE" as const, reassignTo: "" };
    expect(closeBlocker(base)).toBe("Choose what happens to the open work.");
    expect(closeBlocker({ ...base, choice: "REASSIGN" })).toBe("Choose who takes the open work.");
    expect(closeBlocker({ ...base, choice: "REASSIGN", reassignTo: "e1" })).toBeNull();
    expect(closeBlocker({ ...base, choice: "CANCEL" })).toBeNull();
    expect(closeBlocker({ ...base, reviewNote: " " })).toBe("Enter a review note.");
    expect(closeBlocker({ ...base, openCount: 0 })).toBeNull();
  });
});

const progress = { total: 1, counted: 1, done: 0, percent: 0, estimateMinutes: null };
const node = (id: string, children: WbsNodeData[] = []) => ({
  ...leaf(id),
  children,
});
function leaf(id: string): WbsNodeData {
  return {
    id,
    title: id,
    status: "OPEN",
    ownerName: null,
    estimateMinutes: null,
    blockedBy: [],
    blockedByHidden: 0,
    children: [],
  };
}
const phases: WbsPhaseData[] = [
  {
    id: "m1",
    name: "Plan",
    hidden: false,
    status: "OPEN",
    dueAt: null,
    tasks: [node("a", [leaf("a1")]), node("b")],
    progress,
    hiddenItems: 0,
  },
  {
    id: "m2",
    name: "Build",
    hidden: false,
    status: "OPEN",
    dueAt: null,
    tasks: [node("c")],
    progress,
    hiddenItems: 0,
  },
];

describe("WBS tree", () => {
  it("shows every row expanded and hides what a collapsed branch holds", () => {
    expect(visibleRows(phases, new Set()).map((r) => r.key)).toEqual([
      "phase:m1",
      "task:a",
      "task:a1",
      "task:b",
      "phase:m2",
      "task:c",
    ]);
    expect(
      visibleRows(phases, new Set(["phase:m1"])).map((r) => r.key),
    ).toEqual(["phase:m1", "phase:m2", "task:c"]);
  });

  it("follows the tree keyboard model", () => {
    const rows = visibleRows(phases, new Set(["task:a"]));
    expect(treeKeyAction(rows, "phase:m1", "ArrowDown")).toEqual({ focus: "task:a" });
    expect(treeKeyAction(rows, "task:a", "ArrowRight")).toEqual({ toggle: "task:a" });
    const open = visibleRows(phases, new Set());
    expect(treeKeyAction(open, "task:a", "ArrowRight")).toEqual({ focus: "task:a1" });
    expect(treeKeyAction(open, "task:a", "ArrowLeft")).toEqual({ toggle: "task:a" });
    expect(treeKeyAction(open, "task:a1", "ArrowLeft")).toEqual({ focus: "task:a" });
    expect(treeKeyAction(open, "task:b", "ArrowLeft")).toEqual({ focus: "phase:m1" });
    expect(treeKeyAction(open, "phase:m1", "ArrowUp")).toEqual({});
    expect(treeKeyAction(open, "task:c", "Home")).toEqual({ focus: "phase:m1" });
    expect(treeKeyAction(open, "phase:m1", "End")).toEqual({ focus: "task:c" });
    expect(treeKeyAction(open, "missing", "ArrowDown")).toEqual({});
  });

  it("words blocking and progress without inventing numbers", () => {
    expect(blockedByLabel({ blockedBy: [], blockedByHidden: 0 })).toBeNull();
    expect(
      blockedByLabel({ blockedBy: [{ title: "Budget" }, { title: "Scope" }], blockedByHidden: 2 }),
    ).toBe("Blocked by Budget, Scope and 2 hidden");
    expect(blockedByLabel({ blockedBy: [], blockedByHidden: 1 })).toBe("Blocked by 1 hidden");
    expect(phaseProgressLabel({ done: 1, counted: 2, percent: 50 })).toBe("50% (1 of 2)");
    expect(phaseProgressLabel({ done: 0, counted: 0, percent: null })).toBe("No tasks");
  });
});
