"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/app/components/ui/button";
import { TextAreaField } from "@/app/components/ui/form-control";
import { StatusPill } from "@/app/components/ui/status-pill";
import { formatDateTime } from "@/lib/formatting-context";
import {
  DISCUSSION_KIND_LABELS,
  MAX_DISCUSSION_BODY,
  buildCreatePayload,
  canEditMessage,
  canReopenQuestion,
  canResolveQuestion,
  canResolveViaAnswer,
  kindsFor,
  messageName,
  subjectQuery,
  validateBody,
  type DiscussionKind,
  type DiscussionMessage,
  type DiscussionPage,
  type DiscussionSubject,
} from "../_lib/discussions";
import { workRequest } from "../_lib/work-client";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";

/**
 * The thread on a decision or a meeting. Everyone who can see the record sees the
 * whole thread; the API answers 404 to anyone who cannot, which shows here as the
 * panel's own error. A message is corrected, never removed, and a resolved
 * question stays in the thread.
 */
export function DiscussionPanel({
  canWrite,
  onChanged,
  subject,
}: {
  canWrite: boolean;
  /** Called after a change so the screen behind can refresh its counts. */
  onChanged?: () => void;
  subject: DiscussionSubject;
}) {
  const formattingContext = useFormattingContext();
  const [page, setPage] = useState<DiscussionPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState<DiscussionKind>("COMMENT");
  const [body, setBody] = useState("");
  const [replyTo, setReplyTo] = useState<DiscussionMessage | null>(null);
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(
    null,
  );
  const composer = useRef<HTMLDivElement | null>(null);
  const query = subjectQuery(subject);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setPage(await workRequest<DiscussionPage>("work-discussions", `?${query}`));
    } catch (e) {
      setPage(null);
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setProblem(null);
    try {
      await action();
      await load();
      onChanged?.();
      return true;
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "The request failed.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const post = async () => {
    const invalid = validateBody(body);
    if (invalid) {
      setProblem(invalid);
      return;
    }
    const allowed = kindsFor(replyTo);
    const sent = await run(() =>
      workRequest("work-discussions", "", {
        method: "POST",
        body: buildCreatePayload({
          subject,
          kind: allowed.includes(kind) ? kind : allowed[0],
          body,
          parentId: replyTo?.id,
        }),
      }),
    );
    if (sent) {
      setBody("");
      setReplyTo(null);
      setKind("COMMENT");
    }
  };

  const saveEdit = async () => {
    if (!editing) return;
    const invalid = validateBody(editing.body);
    if (invalid) {
      setProblem(invalid);
      return;
    }
    const saved = await run(() =>
      workRequest("work-discussions", `/${editing.id}`, {
        method: "PATCH",
        body: { body: editing.body.trim() },
      }),
    );
    if (saved) setEditing(null);
  };

  const act = (id: string, verb: "resolve" | "reopen") =>
    run(() =>
      workRequest("work-discussions", `/${id}/${verb}`, { method: "POST" }),
    );

  const startReply = (message: DiscussionMessage | null) => {
    setReplyTo(message);
    setKind(message?.kind === "QUESTION" ? "ANSWER" : "COMMENT");
    composer.current?.querySelector("textarea")?.focus();
  };

  const items = page?.items ?? [];
  const byId = new Map(items.map((m) => [m.id, m]));
  const offered = kindsFor(replyTo);
  const activeKind = offered.includes(kind) ? kind : offered[0];

  return (
    <section aria-label="Discussion" className="grid gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="text-sm font-semibold text-foreground">Discussion</h3>
        {page && page.openQuestions > 0 ? (
          <StatusPill tone="warning">
            {`${page.openQuestions} open ${page.openQuestions === 1 ? "question" : "questions"}`}
          </StatusPill>
        ) : null}
      </div>
      {loading && !page ? (
        <div
          aria-busy="true"
          aria-label="Loading discussion"
          className="h-20 animate-pulse rounded-[24px] bg-surface-strong"
          role="status"
        />
      ) : null}
      {error ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
          <Button onClick={() => void load()} size="sm" variant="outline">
            Retry
          </Button>
        </div>
      ) : null}
      {page && items.length === 0 ? (
        <p className="text-sm text-muted">No messages</p>
      ) : null}
      {items.length > 0 ? (
        <ul aria-busy={loading} aria-label="Discussion messages" className="grid gap-2">
          {items.map((message) => {
            const parent = message.parentId
              ? byId.get(message.parentId)
              : undefined;
            const isEditing = editing?.id === message.id;
            return (
              <li
                aria-label={messageName(message)}
                className="grid gap-2 rounded-xl border border-border p-3 text-sm"
                key={message.id}
                style={{
                  marginLeft: `${Math.min(message.depth - 1, 5) * 12}px`,
                }}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-foreground">
                    {message.authorName}
                  </span>
                  <StatusPill
                    tone={message.kind === "QUESTION" ? "info" : "neutral"}
                  >
                    {DISCUSSION_KIND_LABELS[message.kind]}
                  </StatusPill>
                  {message.kind === "QUESTION" ? (
                    <StatusPill tone={message.resolved ? "good" : "warning"}>
                      {message.resolved ? "Resolved" : "Open"}
                    </StatusPill>
                  ) : null}
                  <span className="text-muted">
                    {formatDateTime(message.createdAt, formattingContext)}
                  </span>
                  {message.edited ? (
                    <span className="text-muted">Edited</span>
                  ) : null}
                </div>
                {isEditing ? (
                  <div className="grid gap-2">
                    <TextAreaField
                      label="Edit message"
                      onChange={(next) =>
                        setEditing({ id: message.id, body: next })
                      }
                      rows={3}
                      value={editing.body}
                    />
                    <div className="flex flex-wrap gap-2">
                      <Button
                        loading={busy}
                        onClick={() => void saveEdit()}
                        size="sm"
                      >
                        Save
                      </Button>
                      <Button
                        onClick={() => setEditing(null)}
                        size="sm"
                        variant="secondary"
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <p className="whitespace-pre-wrap break-words text-foreground">
                    {message.body}
                  </p>
                )}
                {canWrite && !isEditing ? (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      aria-label={`Reply to ${messageName(message)}`}
                      onClick={() => startReply(message)}
                      size="xs"
                      variant="outline"
                    >
                      Reply
                    </Button>
                    {canEditMessage(message) ? (
                      <Button
                        aria-label={`Edit ${messageName(message)}`}
                        onClick={() =>
                          setEditing({ id: message.id, body: message.body })
                        }
                        size="xs"
                        variant="outline"
                      >
                        Edit
                      </Button>
                    ) : null}
                    {canResolveQuestion(message, page?.canManage ?? false) ? (
                      <Button
                        aria-label={`Resolve ${messageName(message)}`}
                        disabled={busy}
                        onClick={() => void act(message.id, "resolve")}
                        size="xs"
                        variant="outline"
                      >
                        Resolve
                      </Button>
                    ) : null}
                    {canResolveViaAnswer(message, parent) ? (
                      <Button
                        aria-label={`Resolve the question answered by ${messageName(message)}`}
                        disabled={busy}
                        onClick={() => void act(message.id, "resolve")}
                        size="xs"
                        variant="outline"
                      >
                        Resolve question
                      </Button>
                    ) : null}
                    {canReopenQuestion(message, page?.canManage ?? false) ? (
                      <Button
                        aria-label={`Reopen ${messageName(message)}`}
                        disabled={busy}
                        onClick={() => void act(message.id, "reopen")}
                        size="xs"
                        variant="outline"
                      >
                        Reopen
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {problem ? (
        <p className="text-sm text-danger" role="alert">
          {problem}
        </p>
      ) : null}
      {canWrite && page ? (
        <div className="grid gap-2" ref={composer}>
          {replyTo ? (
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
              <span>{`Replying to ${replyTo.authorName}`}</span>
              <Button
                onClick={() => startReply(null)}
                size="xs"
                variant="secondary"
              >
                Cancel reply
              </Button>
            </div>
          ) : null}
          <div
            aria-label="Message type"
            className="flex flex-wrap gap-2"
            role="group"
          >
            {offered.map((option) => (
              <Button
                aria-pressed={activeKind === option}
                key={option}
                onClick={() => setKind(option)}
                size="sm"
                variant={activeKind === option ? "primary" : "outline"}
              >
                {DISCUSSION_KIND_LABELS[option]}
              </Button>
            ))}
          </div>
          <TextAreaField
            label="Message"
            onChange={setBody}
            rows={3}
            value={body}
          />
          <div className="flex flex-wrap items-center gap-3">
            <Button
              disabled={body.trim().length === 0 || body.length > MAX_DISCUSSION_BODY}
              loading={busy}
              onClick={() => void post()}
            >
              Post
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
