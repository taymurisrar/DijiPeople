"use client";

import { useMemo, useState } from "react";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import {
  LookupField,
  MultiSelectField,
  SelectField,
  TimeField,
} from "@/app/components/ui/form-control";
import {
  AUDIENCE_LABELS,
  CADENCE_LABELS,
  CHANNEL_LABELS,
  DIGEST_AUDIENCES,
  DIGEST_CADENCES,
  DIGEST_CHANNELS,
  WEEKDAY_OPTIONS,
  buildCreatePayload,
  buildUpdatePayload,
  narrowingFor,
  subscriptionToInput,
  validateSubscriptionInput,
  type DigestAudience,
  type DigestCadence,
  type DigestChannel,
  type Subscription,
  type SubscriptionInput,
} from "../_lib/digests";
import { workRequest } from "../_lib/work-client";

export type NamedOption = { id: string; name: string };

function browserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function timezoneOptions(current: string) {
  let zones: string[] = [];
  try {
    zones = (
      Intl as unknown as { supportedValuesOf?: (key: string) => string[] }
    ).supportedValuesOf?.("timeZone") ?? [];
  } catch {
    zones = [];
  }
  const all = new Set(["UTC", ...zones, current]);
  return [...all].sort().map((zone) => ({ value: zone, label: zone }));
}

const EMPTY: SubscriptionInput = {
  audience: "MANAGER",
  cadence: "DAILY",
  channel: "IN_APP",
  projectId: "",
  teamId: "",
  customerId: "",
  weekdays: [],
  time: "08:00",
  timezone: "UTC",
};

/**
 * Create or edit one of the caller's own digest subscriptions. The audience and what
 * it is narrowed to are fixed once made; the schedule and the channel can change. The
 * API refuses an audience the caller does not reach, and the refusal is shown.
 */
export function DigestSubscriptionDialog({
  customers,
  onClose,
  onSaved,
  projects,
  subscription,
  teams,
}: {
  customers: readonly NamedOption[];
  onClose: () => void;
  onSaved: (subscription: Subscription) => void;
  projects: readonly NamedOption[];
  subscription: Subscription | null;
  teams: readonly NamedOption[];
}) {
  const [input, setInput] = useState<SubscriptionInput>(() =>
    subscription
      ? subscriptionToInput(subscription)
      : { ...EMPTY, timezone: browserTimezone() },
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editing = subscription !== null;
  const need = narrowingFor(input.audience);
  const zones = useMemo(() => timezoneOptions(input.timezone), [input.timezone]);
  const patch = (next: Partial<SubscriptionInput>) =>
    setInput((current) => ({ ...current, ...next }));

  const save = async () => {
    const problem = validateSubscriptionInput(input);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onSaved(
        editing
          ? await workRequest<Subscription>(
              "work-digests",
              `/subscriptions/${subscription.id}`,
              { method: "PATCH", body: buildUpdatePayload(input) },
            )
          : await workRequest<Subscription>("work-digests", "/subscriptions", {
              method: "POST",
              body: buildCreatePayload(input),
            }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} variant="secondary">
            Cancel
          </Button>
          <Button loading={busy} onClick={() => void save()}>
            {editing ? "Save subscription" : "Subscribe"}
          </Button>
        </>
      }
      onClose={onClose}
      open
      size="lg"
      title={editing ? "Edit subscription" : "New subscription"}
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            disabled={editing}
            label="Audience"
            onChange={(value) =>
              patch({
                audience: value as DigestAudience,
                projectId: "",
                teamId: "",
                customerId: "",
              })
            }
            options={DIGEST_AUDIENCES.map((value) => ({
              value,
              label: AUDIENCE_LABELS[value],
            }))}
            value={input.audience}
          />
          <SelectField
            label="Cadence"
            onChange={(value) => patch({ cadence: value as DigestCadence })}
            options={DIGEST_CADENCES.map((value) => ({
              value,
              label: CADENCE_LABELS[value],
            }))}
            value={input.cadence}
          />
        </div>
        {need.team ? (
          <LookupField
            disabled={editing}
            label="Team"
            onChange={(value) => patch({ teamId: value })}
            options={teams.map((t) => ({ id: t.id, name: t.name }))}
            value={input.teamId}
          />
        ) : null}
        {need.customer ? (
          <LookupField
            disabled={editing}
            label="Customer"
            onChange={(value) => patch({ customerId: value })}
            options={customers.map((c) => ({ id: c.id, name: c.name }))}
            required
            value={input.customerId}
          />
        ) : null}
        {need.project ? (
          <LookupField
            disabled={editing}
            label="Project"
            onChange={(value) => patch({ projectId: value })}
            options={projects.map((p) => ({ id: p.id, name: p.name }))}
            required={need.projectRequired}
            value={input.projectId}
          />
        ) : null}
        <SelectField
          label="Channel"
          onChange={(value) => patch({ channel: value as DigestChannel })}
          options={DIGEST_CHANNELS.map((value) => ({
            value,
            label: CHANNEL_LABELS[value],
          }))}
          value={input.channel}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <TimeField
            label="Send at"
            onChange={(value) => patch({ time: value })}
            required
            value={input.time}
          />
          <SelectField
            label="Timezone"
            onChange={(value) => patch({ timezone: value })}
            options={zones}
            value={input.timezone}
          />
        </div>
        <MultiSelectField
          label="Send on"
          onChange={(value) => patch({ weekdays: value })}
          options={WEEKDAY_OPTIONS}
          value={input.weekdays}
        />
      </div>
    </Dialog>
  );
}
