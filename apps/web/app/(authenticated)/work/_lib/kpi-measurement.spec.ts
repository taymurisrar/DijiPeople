import {
  bindingPayload,
  blankForm,
  formFromBinding,
  formProblem,
  unitSuffix,
  type Binding,
  type SourceInfo,
} from "./kpi-measurement";

const work: SourceInfo = {
  key: "work.completed_items",
  family: "WORK",
  label: "Work items completed",
  observation: "completed work item",
  unit: "COUNT",
  basis: "RECORDED",
  supportsComplexity: true,
  supportsContext: true,
};
const quality: SourceInfo = {
  ...work,
  key: "quality.accepted_rate",
  family: "QUALITY",
  unit: "PERCENT",
  basis: "VERIFIED",
  supportsComplexity: false,
  supportsContext: false,
};

describe("kpi measurement form", () => {
  it("needs a source and a whole minimum sample", () => {
    const form = { ...blankForm(), sourceKey: work.key };
    expect(formProblem(form, undefined)).toMatch(/source/i);
    expect(formProblem(form, work)).toMatch(/fewest/i);
    expect(formProblem({ ...form, minSampleSize: 1.5 }, work)).toMatch(/whole/i);
    expect(formProblem({ ...form, minSampleSize: 0 }, work)).toMatch(/whole/i);
    expect(formProblem({ ...form, minSampleSize: 3 }, work)).toBeNull();
  });

  it("rejects an unnamed, repeated or zero-weight work type", () => {
    const base = { ...blankForm(), sourceKey: work.key, minSampleSize: 3 };
    expect(formProblem({ ...base, weights: [{ workType: " ", weight: 2 }] }, work)).toMatch(/name/i);
    expect(
      formProblem(
        { ...base, weights: [{ workType: "a", weight: 2 }, { workType: "a", weight: 3 }] },
        work,
      ),
    ).toMatch(/twice/i);
    expect(formProblem({ ...base, weights: [{ workType: "a", weight: 0 }] }, work)).toMatch(/weight/i);
    expect(formProblem({ ...base, weights: [{ workType: "a", weight: null }] }, work)).toMatch(/weight/i);
  });

  it("sends weights and capacity only when the source supports them", () => {
    const form = {
      ...blankForm(),
      sourceKey: work.key,
      minSampleSize: 4,
      weights: [{ workType: " surgery ", weight: 3 }],
      perCapacityHour: true,
    };
    expect(bindingPayload(form, work)).toEqual({
      sourceKey: work.key,
      evidenceRequirement: "RECORDED_OR_VERIFIED",
      minSampleSize: 4,
      complexityMode: "WORK_TYPE_WEIGHTS",
      complexityWeights: { surgery: 3 },
      contextNormalization: "PER_CAPACITY_HOUR",
    });
    expect(bindingPayload({ ...form, sourceKey: quality.key }, quality)).toEqual({
      sourceKey: quality.key,
      evidenceRequirement: "VERIFIED_ONLY",
      minSampleSize: 4,
      complexityMode: "NONE",
      complexityWeights: null,
      contextNormalization: "NONE",
    });
  });

  it("a recorded source is never sent as verified-only", () => {
    const form = { ...blankForm(), sourceKey: work.key, minSampleSize: 2 };
    expect(bindingPayload(form, work).evidenceRequirement).toBe("RECORDED_OR_VERIFIED");
  });

  it("round-trips a saved binding into the form", () => {
    const binding: Binding = {
      id: "b",
      definitionVersionId: "v",
      sourceKey: work.key,
      evidenceRequirement: "RECORDED_OR_VERIFIED",
      minSampleSize: 6,
      complexityMode: "WORK_TYPE_WEIGHTS",
      complexityWeights: { a: 2 },
      contextNormalization: "PER_CAPACITY_HOUR",
    };
    const form = formFromBinding(binding);
    expect(form).toEqual({
      sourceKey: work.key,
      evidenceRequirement: "RECORDED_OR_VERIFIED",
      minSampleSize: 6,
      weights: [{ workType: "a", weight: 2 }],
      perCapacityHour: true,
    });
    expect(bindingPayload(form, work).complexityWeights).toEqual({ a: 2 });
  });

  it("labels units", () => {
    expect(unitSuffix("PERCENT")).toBe("%");
    expect(unitSuffix("MINUTES")).toBe(" min");
    expect(unitSuffix("COUNT_PER_CAPACITY_HOUR")).toBe(" per hour");
    expect(unitSuffix("COUNT")).toBe("");
  });
});
