"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import { StatusPill } from "@/app/components/ui/status-pill";
import { formatDateTime } from "@/lib/formatting-context";
import {
  STATUS_LABELS,
  SUPPRESSION_LABELS,
  metricText,
  sourceHref,
  statusTone,
  type DigestItem,
  type DigestRunDetail,
} from "../_lib/digests";
import { workRequest } from "../_lib/work-client";
import { SummaryTile } from "./summary-tile";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";

function ItemRow({ item, internal }: { item: DigestItem; internal: boolean }) {
  const href = internal ? sourceHref(item) : null;
  return (
    <li className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      {href ? (
        <a className="font-medium text-accent underline" href={href}>
          {item.label}
        </a>
      ) : (
        <span className="font-medium">{item.label}</span>
      )}
      {item.status ? (
        <span className="text-xs text-muted">{item.status}</span>
      ) : null}
      {item.detail ? (
        <span className="text-sm text-muted">{item.detail}</span>
      ) : null}
      {item.exception ? <StatusPill tone="warning">Exception</StatusPill> : null}
    </li>
  );
}

/**
 * One digest, read in full: its figures, then each section with a link from every
 * item to the record it came from. A customer report waiting for approval offers an
 * Approve button that names the exact content read, so a report that changed after
 * it was opened is refused rather than approved unseen.
 */
export function DigestRunDialog({
  canApprove,
  onChanged,
  onClose,
  runId,
}: {
  canApprove: boolean;
  onChanged: () => void;
  onClose: () => void;
  runId: string;
}) {
  const formattingContext = useFormattingContext();
  const [run, setRun] = useState<DigestRunDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setRun(await workRequest<DigestRunDetail>("work-digests", `/runs/${runId}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setLoading(false);
    }
  }, [runId]);

  useEffect(() => {
    void load();
  }, [load]);

  const approve = async () => {
    if (!run?.contentHash) return;
    setBusy(true);
    setError(null);
    try {
      await workRequest("work-digests", `/runs/${run.id}/approve`, {
        method: "POST",
        body: { contentHash: run.contentHash },
      });
      onChanged();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
      // A changed report is shown again so it can be read before approving.
      await load();
    } finally {
      setBusy(false);
    }
  };

  const content = run?.content ?? null;
  const customer = run?.audience === "CUSTOMER";

  return (
    <Dialog
      busy={busy}
      footer={
        <>
          {canApprove && run?.status === "PENDING_APPROVAL" ? (
            <Button loading={busy} onClick={() => void approve()}>
              Approve and send
            </Button>
          ) : null}
          <Button onClick={onClose} variant="secondary">
            Close
          </Button>
        </>
      }
      onClose={onClose}
      open
      size="xl"
      title={content?.title ?? "Digest"}
    >
      <div aria-busy={loading} className="grid gap-5">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        {loading && !run ? <p className="text-sm text-muted">Loading</p> : null}
        {run ? (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <StatusPill tone={statusTone(run.status)}>
                {STATUS_LABELS[run.status]}
              </StatusPill>
              <span className="text-sm text-muted">
                {formatDateTime(run.periodStart, formattingContext)} to {formatDateTime(run.periodEnd, formattingContext)}
              </span>
              {run.suppressionReason ? (
                <span className="text-sm text-muted">
                  {SUPPRESSION_LABELS[run.suppressionReason] ??
                    run.suppressionReason}
                </span>
              ) : null}
            </div>
            {run.status === "FAILED" && run.failureReason ? (
              <p className="text-sm text-danger" role="alert">
                {run.failureReason}
              </p>
            ) : null}
            {content ? (
              <>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {content.metrics.map((metric) => (
                    <SummaryTile
                      key={metric.key}
                      label={metric.label}
                      value={metricText(metric)}
                    />
                  ))}
                </div>
                {content.truncated ? (
                  <p className="text-sm text-muted">
                    Some figures cover only the first records found.
                  </p>
                ) : null}
                {content.sections.length === 0 ? (
                  <p className="text-sm text-muted">Nothing to report.</p>
                ) : null}
                {content.sections.map((section) => (
                  <section
                    aria-label={section.title}
                    className="grid gap-2"
                    key={section.key}
                  >
                    <h4 className="text-sm font-semibold text-foreground">
                      {section.title}
                      <span className="ml-2 font-normal text-muted">
                        {section.total}
                      </span>
                    </h4>
                    {section.items.length === 0 ? (
                      <p className="text-sm text-muted">None</p>
                    ) : (
                      <ul className="grid gap-2">
                        {section.items.map((item, index) => (
                          <ItemRow
                            internal={!customer}
                            item={item}
                            key={`${item.id ?? "row"}-${index}`}
                          />
                        ))}
                      </ul>
                    )}
                  </section>
                ))}
              </>
            ) : null}
          </>
        ) : null}
      </div>
    </Dialog>
  );
}
