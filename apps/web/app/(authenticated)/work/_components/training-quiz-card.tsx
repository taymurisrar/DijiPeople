"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import { CheckboxField, TextField } from "@/app/components/ui/form-control";
import { SectionCard } from "@/app/components/ui/section-card";
import { StatusPill } from "@/app/components/ui/status-pill";
import {
  buildQuizPayload,
  emptyQuestion,
  formFromQuiz,
  type AuthorQuiz,
  type QuizForm,
} from "../_lib/training-quizzes";
import { workRequest } from "../_lib/work-client";

/**
 * The quiz of a course for someone who manages the catalogue. The server refuses a change once
 * anyone has attempted it, so the card says how many attempts there are and offers archive and
 * a fresh quiz instead.
 */
export function TrainingQuizCard({ courseId }: { courseId: string }) {
  const [quiz, setQuiz] = useState<AuthorQuiz | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await workRequest<{ quiz: AuthorQuiz | null }>("training-quizzes", `/by-course/${courseId}`);
      setQuiz(res.quiz);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    }
  }, [courseId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-on-mount; the state is set after the await
    void load();
  }, [load]);

  const toggleArchive = async () => {
    if (!quiz) return;
    try {
      await workRequest("training-quizzes", `/${quiz.id}/${quiz.isArchived ? "restore" : "archive"}`, {
        method: "POST",
        body: {},
      });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    }
  };

  return (
    <SectionCard title="Quiz">
      <div className="grid min-w-0 gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        {quiz === undefined && !error ? (
          <div aria-busy="true" aria-label="Loading quiz" className="h-16 animate-pulse rounded-2xl bg-surface-strong" role="status" />
        ) : null}
        {quiz ? (
          <div className="grid gap-2 text-sm">
            <p className="flex flex-wrap items-center gap-2 font-medium">
              {quiz.title}
              {quiz.isArchived ? <StatusPill tone="muted">Archived</StatusPill> : <StatusPill tone="good">Active</StatusPill>}
            </p>
            <p>
              {`Pass mark ${quiz.passPercent}%, ${quiz.questions.length} question${quiz.questions.length === 1 ? "" : "s"}, ${
                quiz.maxAttempts ? `${quiz.maxAttempts} attempts` : "unlimited attempts"
              }, ${quiz.attemptCount} attempt${quiz.attemptCount === 1 ? "" : "s"} made`}
            </p>
          </div>
        ) : null}
        {quiz !== undefined ? (
          <div className="flex flex-wrap gap-3">
            <Button onClick={() => setEditing(true)} variant="outline">
              {quiz ? "Edit quiz" : "Create quiz"}
            </Button>
            {quiz ? (
              <Button onClick={() => void toggleArchive()} variant="outline">
                {quiz.isArchived ? "Restore quiz" : "Archive quiz"}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      {editing ? (
        <QuizEditor
          courseId={courseId}
          onClose={() => setEditing(false)}
          onDone={async () => {
            setEditing(false);
            await load();
          }}
          quiz={quiz ?? null}
        />
      ) : null}
    </SectionCard>
  );
}

function QuizEditor({
  courseId,
  onClose,
  onDone,
  quiz,
}: {
  courseId: string;
  onClose: () => void;
  onDone: () => Promise<void>;
  quiz: AuthorQuiz | null;
}) {
  const [form, setForm] = useState<QuizForm>(() => formFromQuiz(quiz));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const patchQuestion = (i: number, patch: Partial<QuizForm["questions"][number]>) =>
    setForm((f) => ({ ...f, questions: f.questions.map((q, qi) => (qi === i ? { ...q, ...patch } : q)) }));

  const submit = async () => {
    const built = buildQuizPayload(form);
    if (!built.ok) {
      setError(built.message);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await workRequest("training-quizzes", `/by-course/${courseId}`, { method: "PUT", body: built.payload });
      await onDone();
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
          <Button loading={busy} onClick={() => void submit()}>
            Save quiz
          </Button>
        </>
      }
      onClose={onClose}
      open
      title={quiz ? "Edit quiz" : "Create quiz"}
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <TextField label="Quiz title" onChange={(v) => setForm({ ...form, title: v })} required value={form.title} />
        <TextField label="Pass mark percent" onChange={(v) => setForm({ ...form, passPercent: v })} value={form.passPercent} />
        <TextField label="Attempts allowed" onChange={(v) => setForm({ ...form, maxAttempts: v })} value={form.maxAttempts} />
        {form.questions.map((q, i) => (
          <fieldset className="grid gap-3 rounded-2xl border border-border p-4" key={i}>
            <legend className="px-2 text-sm font-semibold">{`Question ${i + 1}`}</legend>
            <TextField label={`Question ${i + 1} text`} onChange={(v) => patchQuestion(i, { prompt: v })} value={q.prompt} />
            <TextField label={`Question ${i + 1} points`} onChange={(v) => patchQuestion(i, { points: v })} value={q.points} />
            {q.options.map((o, oi) => (
              <div className="grid gap-2" key={oi}>
                <TextField
                  label={`Option ${oi + 1} of question ${i + 1}`}
                  onChange={(v) =>
                    patchQuestion(i, { options: q.options.map((x, xi) => (xi === oi ? { ...x, text: v } : x)) })
                  }
                  value={o.text}
                />
                <CheckboxField
                  checked={o.isCorrect}
                  label={`Correct option ${oi + 1} of question ${i + 1}`}
                  onChange={(checked) =>
                    patchQuestion(i, { options: q.options.map((x, xi) => (xi === oi ? { ...x, isCorrect: checked } : x)) })
                  }
                />
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={q.options.length >= 8}
                onClick={() => patchQuestion(i, { options: [...q.options, { text: "", isCorrect: false }] })}
                variant="secondary"
              >
                {`Add option to question ${i + 1}`}
              </Button>
              {form.questions.length > 1 ? (
                <Button
                  onClick={() => setForm({ ...form, questions: form.questions.filter((_, qi) => qi !== i) })}
                  variant="secondary"
                >
                  {`Remove question ${i + 1}`}
                </Button>
              ) : null}
            </div>
          </fieldset>
        ))}
        <div>
          <Button
            onClick={() => setForm({ ...form, questions: [...form.questions, emptyQuestion()] })}
            variant="secondary"
          >
            Add question
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
