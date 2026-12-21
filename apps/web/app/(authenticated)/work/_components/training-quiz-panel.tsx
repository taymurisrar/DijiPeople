"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/app/components/ui/button";
import { CheckboxField } from "@/app/components/ui/form-control";
import { StatusPill } from "@/app/components/ui/status-pill";
import {
  attemptSummary,
  buildAnswers,
  type AttemptResult,
  type TakerQuiz,
} from "../_lib/training-quizzes";
import { workRequest } from "../_lib/work-client";

/**
 * The quiz of an assignment, taken inside the training dialog. The server never sends which
 * option is correct; it grades and returns the points, so this only collects the chosen options.
 */
export function QuizPanel({
  assignmentId,
  onPassed,
}: {
  assignmentId: string;
  onPassed: () => Promise<void>;
}) {
  const [quiz, setQuiz] = useState<TakerQuiz | null | undefined>(undefined);
  const [chosen, setChosen] = useState<Record<string, string[]>>({});
  const [result, setResult] = useState<AttemptResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await workRequest<{ quiz: TakerQuiz | null }>("training-assignments", `/${assignmentId}/quiz`);
      setQuiz(res.quiz);
    } catch {
      setQuiz(null);
    }
  }, [assignmentId]);

  useEffect(() => {
     
    void load();
  }, [load]);

  if (!quiz) return null;
  const exhausted = quiz.maxAttempts !== null && quiz.attemptsUsed >= quiz.maxAttempts && !quiz.passed;
  const toggle = (questionId: string, optionId: string, multiple: boolean, on: boolean) =>
    setChosen((c) => {
      const current = c[questionId] ?? [];
      const next = multiple
        ? on
          ? [...current, optionId]
          : current.filter((id) => id !== optionId)
        : on
          ? [optionId]
          : [];
      return { ...c, [questionId]: next };
    });

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await workRequest<AttemptResult>("training-assignments", `/${assignmentId}/quiz/attempts`, {
        method: "POST",
        body: buildAnswers(quiz, chosen),
      });
      setResult(res);
      setChosen({});
      await load();
      if (res.passed) await onPassed();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label={`Quiz: ${quiz.title}`} className="grid gap-3 rounded-2xl border border-border p-4">
      <h4 className="flex flex-wrap items-center gap-2 text-base font-semibold">
        {`Quiz: ${quiz.title}`}
        {quiz.passed ? <StatusPill tone="good">Passed</StatusPill> : null}
      </h4>
      <p className="text-sm">
        {`Pass mark ${quiz.passPercent}%. Attempts used ${quiz.attemptsUsed}${quiz.maxAttempts ? ` of ${quiz.maxAttempts}` : ""}.`}
      </p>
      {result ? (
        <p className="text-sm font-medium" role="status">
          {attemptSummary(result)}
        </p>
      ) : null}
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
      {quiz.passed || exhausted ? null : (
        <>
          {quiz.questions.map((q, i) => (
            <fieldset className="grid gap-2" key={q.id}>
              <legend className="text-sm font-medium">{`${i + 1}. ${q.prompt} (${q.points} point${q.points === 1 ? "" : "s"})`}</legend>
              {q.options.map((o) => (
                <CheckboxField
                  checked={(chosen[q.id] ?? []).includes(o.id)}
                  key={o.id}
                  label={o.text}
                  onChange={(on) => toggle(q.id, o.id, q.allowMultiple, on)}
                />
              ))}
            </fieldset>
          ))}
          <div>
            <Button loading={busy} onClick={() => void submit()} variant="secondary">
              Submit answers
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
