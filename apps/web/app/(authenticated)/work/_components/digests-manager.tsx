"use client";

import { useState } from "react";
import { SegmentedControl } from "@/app/components/ui/segmented-control";
import type {
  DigestRun,
  Page,
  Subscription,
} from "../_lib/digests";
import { DigestRunDialog } from "./digest-run-dialog";
import { DigestRunsPanel } from "./digest-runs-panel";
import {
  DigestSubscriptionDialog,
  type NamedOption,
} from "./digest-subscription-dialog";
import { DigestSubscriptionsPanel } from "./digest-subscriptions-panel";

type View = "subscriptions" | "digests" | "approvals" | "team";

/**
 * The Digests screen: the caller's own subscriptions and digests, the customer
 * reports they may approve, and the status of the subscriptions of people they
 * manage. Who may hold which audience, approve, or switch another person's
 * subscription off is the API's decision on every call.
 */
export function DigestsManager({
  canManage,
  customers,
  initialRuns,
  initialSubscriptions,
  openRunId,
  projects,
  teams,
}: {
  canManage: boolean;
  customers: NamedOption[];
  initialRuns: Page<DigestRun>;
  initialSubscriptions: Page<Subscription>;
  openRunId?: string;
  projects: NamedOption[];
  teams: NamedOption[];
}) {
  const [view, setView] = useState<View>(openRunId ? "digests" : "subscriptions");
  const [refreshKey, setRefreshKey] = useState(0);
  const [editing, setEditing] = useState<Subscription | "new" | null>(null);
  const [open, setOpen] = useState<{ id: string; approve: boolean } | null>(
    openRunId ? { id: openRunId, approve: false } : null,
  );
  const refresh = () => setRefreshKey((value) => value + 1);

  const options = [
    { label: "My subscriptions", value: "subscriptions" as const },
    { label: "My digests", value: "digests" as const },
    ...(canManage
      ? [
          { label: "Approvals", value: "approvals" as const },
          { label: "Team", value: "team" as const },
        ]
      : []),
  ];

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
      <div className="max-w-full overflow-x-auto">
        <SegmentedControl
          label="View"
          onChange={setView}
          options={options}
          value={view}
        />
      </div>
      <div hidden={view !== "subscriptions"}>
        <DigestSubscriptionsPanel
          canWrite
          initialPage={initialSubscriptions}
          mode="own"
          onEdit={setEditing}
          onGenerated={(run) => {
            refresh();
            setView("digests");
            setOpen({ id: run.id, approve: false });
          }}
          onNew={() => setEditing("new")}
          refreshKey={refreshKey}
        />
      </div>
      <div hidden={view !== "digests"}>
        <DigestRunsPanel
          canWrite
          initialPage={initialRuns}
          onOpen={(run) => setOpen({ id: run.id, approve: false })}
          refreshKey={refreshKey}
          scope="own"
        />
      </div>
      {canManage ? (
        <>
          <div hidden={view !== "approvals"}>
            <DigestRunsPanel
              canWrite
              onOpen={(run) => setOpen({ id: run.id, approve: true })}
              refreshKey={refreshKey}
              scope="approvals"
            />
          </div>
          <div hidden={view !== "team"}>
            <DigestSubscriptionsPanel
              canWrite
              mode="managed"
              refreshKey={refreshKey}
            />
          </div>
        </>
      ) : null}
      {editing ? (
        <DigestSubscriptionDialog
          customers={customers}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refresh();
          }}
          projects={projects}
          subscription={editing === "new" ? null : editing}
          teams={teams}
        />
      ) : null}
      {open ? (
        <DigestRunDialog
          canApprove={open.approve}
          onChanged={refresh}
          onClose={() => setOpen(null)}
          runId={open.id}
        />
      ) : null}
    </div>
  );
}
