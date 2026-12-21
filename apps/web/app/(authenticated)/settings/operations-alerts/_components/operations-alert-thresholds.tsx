"use client";

import { useState } from "react";
import { Button } from "@/app/components/ui/button";
import { NumberField } from "@/app/components/ui/form-control";
import { SectionCard } from "@/app/components/ui/section-card";
import { messageFromErrorBody } from "../../../work/_lib/work-items";

export type ThresholdItem = {
  key: string;
  value: number;
  defaultValue: number;
  min: number;
  max: number;
};

const LABELS: Record<string, { label: string; unit: string }> = {
  workOpsOvertimePercent: { label: "Sustained overtime", unit: "% of capacity" },
  workOpsOvertimeMinDays: { label: "Overtime days", unit: "days" },
  workOpsMissingTimePercent: { label: "Missing time", unit: "% of capacity" },
  workOpsMissingTimeMinCapacityMinutes: {
    label: "Missing time minimum capacity",
    unit: "minutes",
  },
  workOpsOverAllocationPercent: {
    label: "Over-allocation",
    unit: "% of capacity",
  },
};

/** Why a draft value would be refused, or null: the API enforces the same range. */
export function thresholdProblem(
  draft: number | null,
  item: Pick<ThresholdItem, "min" | "max">,
): string | null {
  if (draft === null || !Number.isInteger(draft)) return "Enter a whole number.";
  if (draft < item.min || draft > item.max) {
    return `Must be from ${item.min} to ${item.max}.`;
  }
  return null;
}

async function patchThresholds(updates: Array<{ key: string; value: number }>) {
  const response = await fetch("/api/tenant-settings/system", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      updates: updates.map((update) => ({ category: "system", ...update })),
    }),
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(
      messageFromErrorBody(
        body,
        response.status === 403
          ? "You do not have permission to change these thresholds."
          : "The request failed. Try again.",
      ),
    );
  }
}

export function OperationsAlertThresholds({
  initialItems,
  canWrite,
}: {
  initialItems: ThresholdItem[];
  canWrite: boolean;
}) {
  const [saved, setSaved] = useState<Record<string, number>>(() =>
    Object.fromEntries(initialItems.map((item) => [item.key, item.value])),
  );
  const [drafts, setDrafts] = useState<Record<string, number | null>>(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const problems = Object.fromEntries(
    initialItems.map((item) => [
      item.key,
      thresholdProblem(drafts[item.key] ?? null, item),
    ]),
  );
  const changed = initialItems.filter((item) => drafts[item.key] !== saved[item.key]);
  const hasProblem = Object.values(problems).some(Boolean);

  const write = async (updates: Array<{ key: string; value: number }>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await patchThresholds(updates);
      setSaved((current) => ({
        ...current,
        ...Object.fromEntries(updates.map((u) => [u.key, u.value])),
      }));
      setDrafts((current) => ({
        ...current,
        ...Object.fromEntries(updates.map((u) => [u.key, u.value])),
      }));
      setNotice("Saved.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SectionCard title="Alert thresholds">
      <div className="grid gap-5">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p className="text-sm text-foreground" role="status">
            {notice}
          </p>
        ) : null}
        <ul className="grid gap-4">
          {initialItems.map((item) => {
            const meta = LABELS[item.key] ?? { label: item.key, unit: "" };
            const draft = drafts[item.key] ?? null;
            const problem = problems[item.key];
            return (
              <li
                className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto]"
                key={item.key}
              >
                <NumberField
                  disabled={!canWrite || busy}
                  error={drafts[item.key] !== saved[item.key] ? (problem ?? undefined) : undefined}
                  label={`${meta.label} (${meta.unit})`}
                  max={item.max}
                  min={item.min}
                  onChange={(next) =>
                    setDrafts((current) => ({ ...current, [item.key]: next }))
                  }
                  value={draft}
                />
                <div className="flex items-center gap-3">
                  <span className="text-sm text-muted">
                    Default {item.defaultValue}
                  </span>
                  {canWrite ? (
                    <Button
                      aria-label={`Reset ${meta.label} to default`}
                      disabled={busy || saved[item.key] === item.defaultValue}
                      onClick={() =>
                        void write([{ key: item.key, value: item.defaultValue }])
                      }
                      size="sm"
                      variant="outline"
                    >
                      Reset
                    </Button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
        {canWrite ? (
          <div className="flex justify-end">
            <Button
              disabled={changed.length === 0 || hasProblem}
              loading={busy}
              onClick={() =>
                void write(
                  changed.map((item) => ({
                    key: item.key,
                    value: drafts[item.key] as number,
                  })),
                )
              }
            >
              Save thresholds
            </Button>
          </div>
        ) : null}
      </div>
    </SectionCard>
  );
}
