"use client";

import { useState } from "react";
import { SelectField, TextAreaField } from "@/app/components/ui/form-control";
import {
  CRITERION_RESULTS,
  OUTCOME_LABELS,
  QUALITY_OUTCOMES,
  RESULT_LABELS,
  buildDrawPayload,
  buildSubmitPayload,
  buildWaivePayload,
  type DefectCategory,
  type QualityPlan,
  type QualityReview,
} from "../_lib/quality";
import { workRequest } from "../_lib/work-client";
import { ActionDialog, send } from "./blocker-dialogs";

export type QualityPending =
  | { kind: "review" | "waive"; review: QualityReview }
  | { kind: "draw"; plan: QualityPlan };

const RESULT_OPTIONS = [
  { value: "", label: "Not answered" },
  ...CRITERION_RESULTS.map((value) => ({ value, label: RESULT_LABELS[value] })),
];
const OUTCOME_OPTIONS = [
  { value: "", label: "Choose an outcome" },
  ...QUALITY_OUTCOMES.map((value) => ({ value, label: OUTCOME_LABELS[value] })),
];

/** Submit or waive a review, or draw a plan's sample. The API decides if each is allowed. */
export function QualityDialogs({
  categories,
  onClose,
  onDone,
  pending,
  period,
}: {
  categories: DefectCategory[];
  onClose: () => void;
  onDone: () => void;
  pending: QualityPending | null;
  period: { from: string; to: string };
}) {
  if (!pending) return null;
  const done = () => {
    onDone();
    onClose();
  };
  switch (pending.kind) {
    case "review":
      return (
        <ReviewDialog
          categories={categories}
          onClose={onClose}
          onDone={done}
          review={pending.review}
        />
      );
    case "waive":
      return <WaiveDialog onClose={onClose} onDone={done} review={pending.review} />;
    case "draw":
      return <DrawDialog onClose={onClose} onDone={done} period={period} plan={pending.plan} />;
  }
}

function ReviewDialog({
  categories,
  onClose,
  onDone,
  review,
}: {
  categories: DefectCategory[];
  onClose: () => void;
  onDone: () => void;
  review: QualityReview;
}) {
  const [results, setResults] = useState<Record<string, string>>({});
  const [outcome, setOutcome] = useState("");
  const [category, setCategory] = useState("");
  const [note, setNote] = useState("");
  return (
    <ActionDialog
      confirmLabel="Submit review"
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(
          buildSubmitPayload({
            version: review.version,
            criteria: review.rubric.criteria,
            results,
            outcome,
            defectCategoryKey: category,
            note,
          }),
          (body) =>
            workRequest("work-quality", `/reviews/${review.id}/submit`, { method: "POST", body }),
        );
        if (!problem) onDone();
        return problem;
      }}
      title={`Review: ${review.workItem.title}`}
    >
      {review.rubric.criteria.map((c) => (
        <SelectField
          key={c.key}
          label={c.required ? c.label : `${c.label} (optional)`}
          onChange={(value) => setResults((r) => ({ ...r, [c.key]: value }))}
          options={RESULT_OPTIONS}
          value={results[c.key] ?? ""}
        />
      ))}
      <SelectField label="Outcome" onChange={setOutcome} options={OUTCOME_OPTIONS} value={outcome} />
      {outcome && outcome !== "ACCEPTED" ? (
        <SelectField
          label="Defect category"
          onChange={setCategory}
          options={[
            { value: "", label: "None" },
            ...categories.filter((c) => c.isActive).map((c) => ({ value: c.key, label: c.name })),
          ]}
          value={category}
        />
      ) : null}
      <TextAreaField label="Note" onChange={setNote} value={note} />
    </ActionDialog>
  );
}

function WaiveDialog({
  onClose,
  onDone,
  review,
}: {
  onClose: () => void;
  onDone: () => void;
  review: QualityReview;
}) {
  const [reason, setReason] = useState("");
  return (
    <ActionDialog
      confirmLabel="Waive sample"
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(buildWaivePayload(review.version, reason), (body) =>
          workRequest("work-quality", `/reviews/${review.id}/waive`, { method: "POST", body }),
        );
        if (!problem) onDone();
        return problem;
      }}
      title={`Waive: ${review.workItem.title}`}
    >
      <TextAreaField label="Reason" onChange={setReason} value={reason} />
    </ActionDialog>
  );
}

function DrawDialog({
  onClose,
  onDone,
  period,
  plan,
}: {
  onClose: () => void;
  onDone: () => void;
  period: { from: string; to: string };
  plan: QualityPlan;
}) {
  const [result, setResult] = useState<string | null>(null);
  return (
    <ActionDialog
      confirmLabel="Draw sample"
      onClose={onClose}
      onSubmit={async () => {
        const drawn = await workRequest<{ eligible: number; created: number; alreadySampled: number }>(
          "work-quality",
          `/plans/${plan.id}/draw`,
          { method: "POST", body: buildDrawPayload(period) },
        );
        setResult(
          `${drawn.created} new samples from ${drawn.eligible} finished items (${drawn.alreadySampled} already sampled).`,
        );
        onDone();
        return null;
      }}
      title={`Draw sample: ${plan.name}`}
    >
      <p className="text-sm text-foreground">{`${period.from} to ${period.to}, ${plan.ratePercent}%`}</p>
      {result ? (
        <p className="text-sm text-foreground" role="status">
          {result}
        </p>
      ) : null}
    </ActionDialog>
  );
}
