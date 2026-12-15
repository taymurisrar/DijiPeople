"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ConfirmationDialog,
  useSideToast,
} from "@/app/components/notifications";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import { EmptyState } from "@/app/components/ui/empty-state";
import { SegmentedControl } from "@/app/components/ui/segmented-control";
import { StatusPill } from "@/app/components/ui/status-pill";
import {
  getTemplateRevision,
  listTemplateRevisions,
  restoreTemplateRevision,
  type EditableEmailTemplate,
  type TemplateRevisionDetail,
  type TemplateRevisionSummary,
} from "../templates/_lib/email-template-client";
import {
  authorLabel,
  canRestoreRevision,
  mergeRevisionPages,
  relativeTime,
  revisionPills,
} from "../templates/_lib/email-template-history";
import { ErrorBanner } from "./notification-ui";

const PAGE_SIZE = 20;

function messageOf(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

/*
 * WP-04.S3. Every save of a template is a revision; this lists them, shows one
 * read-only and restores one. A restore is a new save of that content, so it
 * appears in the list as the newest entry (or as the existing revision, when the
 * content is one the template has had before) and nothing in the list changes.
 */
export function EmailTemplateHistoryDialog({
  canManage,
  onClose,
  onRestored,
  open,
  template,
}: {
  canManage: boolean;
  onClose: () => void;
  onRestored: (restored: { subjectTemplate: string; htmlTemplate: string }) => void;
  open: boolean;
  template: Pick<EditableEmailTemplate, "id" | "status">;
}) {
  const { notifySuccess, toast } = useSideToast();
  const [items, setItems] = useState<TemplateRevisionSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<TemplateRevisionDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [view, setView] = useState<"html" | "text">("html");
  const [confirming, setConfirming] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const detailSequence = useRef(0);

  const load = useCallback(
    async (nextPage: number, replace: boolean) => {
      setLoading(true);
      setError(null);
      try {
        const result = await listTemplateRevisions(template.id, nextPage, PAGE_SIZE);
        setItems((current) =>
          replace ? result.items : mergeRevisionPages(current, result.items),
        );
        setTotal(result.total);
        setPage(nextPage);
        return result.items;
      } catch (err) {
        setError(messageOf(err, "The history could not be loaded."));
        return [];
      } finally {
        setLoading(false);
      }
    },
    [template.id],
  );

  const select = useCallback(
    async (revisionId: string) => {
      const sequence = ++detailSequence.current;
      setSelectedId(revisionId);
      setDetail(null);
      setDetailLoading(true);
      try {
        const result = await getTemplateRevision(template.id, revisionId);
        if (sequence === detailSequence.current) setDetail(result);
      } catch (err) {
        if (sequence === detailSequence.current) {
          setError(messageOf(err, "The revision could not be loaded."));
        }
      } finally {
        if (sequence === detailSequence.current) setDetailLoading(false);
      }
    },
    [template.id],
  );

  useEffect(() => {
    if (!open) return;
    setSelectedId(null);
    setDetail(null);
    void load(1, true);
  }, [load, open]);

  async function restore() {
    if (!detail) return;
    setRestoring(true);
    try {
      const restored = await restoreTemplateRevision(template.id, detail.id);
      setConfirming(false);
      onRestored({
        subjectTemplate: restored.subjectTemplate,
        htmlTemplate: restored.htmlTemplate,
      });
      notifySuccess(`Revision ${detail.revision} restored`);
      const first = await load(1, true);
      const current = first.find((item) => item.equalsCurrent) ?? first[0];
      if (current) await select(current.id);
    } catch (err) {
      setConfirming(false);
      setError(messageOf(err, "The revision could not be restored."));
    } finally {
      setRestoring(false);
    }
  }

  const restorable = detail ? canRestoreRevision(detail, template, canManage) : false;

  return (
    <>
      <Dialog
        busy={restoring}
        onClose={onClose}
        open={open && !confirming}
        size="xl"
        title="History"
      >
        <div className="grid gap-4" aria-busy={loading}>
          <ErrorBanner message={error} />
          {!loading && items.length === 0 && !error ? (
            <EmptyState description="Nothing has been saved yet." title="No revisions" />
          ) : (
            <div className="grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
              <div className="grid min-w-0 content-start gap-2">
                <ul aria-label="Revisions" className="grid gap-2">
                  {items.map((item) => (
                    <li key={item.id}>
                      <button
                        aria-current={item.id === selectedId ? "true" : undefined}
                        className={`grid w-full gap-1 rounded-2xl border px-4 py-3 text-left text-sm transition hover:bg-surface ${
                          item.id === selectedId
                            ? "border-accent bg-accent-soft"
                            : "border-border bg-white"
                        }`}
                        onClick={() => void select(item.id)}
                        type="button"
                      >
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-foreground">
                            Revision {item.revision}
                          </span>
                          {revisionPills(item).map((pill) => (
                            <StatusPill key={pill.label} tone={pill.tone}>
                              {pill.label}
                            </StatusPill>
                          ))}
                        </span>
                        <span className="text-muted">
                          {relativeTime(item.createdAt)} · {authorLabel(item)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
                {items.length < total ? (
                  <Button
                    loading={loading}
                    onClick={() => void load(page + 1, false)}
                    type="button"
                    variant="secondary"
                  >
                    Load more
                  </Button>
                ) : null}
              </div>

              <div className="min-w-0" aria-busy={detailLoading}>
                {detailLoading ? (
                  <p className="text-sm text-muted" role="status">
                    Loading…
                  </p>
                ) : detail ? (
                  <div className="grid gap-3">
                    <div className="rounded-2xl border border-border bg-white px-4 py-3">
                      <div className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
                        Subject
                      </div>
                      <div
                        className="mt-1 break-words text-sm font-semibold text-foreground"
                        data-testid="revision-subject"
                      >
                        {detail.subjectTemplate}
                      </div>
                    </div>
                    <SegmentedControl
                      label="Format"
                      onChange={setView}
                      options={[
                        { label: "Formatted", value: "html" },
                        { label: "Plain text", value: "text" },
                      ]}
                      value={view}
                    />
                    {view === "html" ? (
                      <iframe
                        className="h-[320px] w-full rounded-2xl border border-border bg-white"
                        sandbox=""
                        srcDoc={detail.htmlTemplate}
                        title="Revision preview"
                      />
                    ) : (
                      <pre className="max-h-[320px] overflow-auto whitespace-pre-wrap break-words rounded-2xl border border-border bg-white p-4 font-sans text-sm text-foreground">
                        {detail.textTemplate ?? ""}
                      </pre>
                    )}
                    {restorable ? (
                      <div className="flex justify-end">
                        <Button
                          onClick={() => setConfirming(true)}
                          type="button"
                        >
                          Restore
                        </Button>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          )}
          {loading && items.length === 0 ? (
            <p className="text-sm text-muted" role="status">
              Loading…
            </p>
          ) : null}
        </div>
      </Dialog>
      <ConfirmationDialog
        confirmLabel="Restore"
        isLoading={restoring}
        isOpen={open && confirming}
        onCancel={() => setConfirming(false)}
        onConfirm={restore}
        title={detail ? `Restore revision ${detail.revision}?` : "Restore revision?"}
      />
      {toast}
    </>
  );
}
