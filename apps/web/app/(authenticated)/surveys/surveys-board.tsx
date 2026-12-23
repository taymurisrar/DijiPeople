"use client";

import { useCallback, useEffect, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import { EmptyState } from "@/app/components/ui/empty-state";
import { CheckboxField, MultiSelectField, NumberField, SelectField, TextAreaField, TextField } from "@/app/components/ui/form-control";
import { SectionCard } from "@/app/components/ui/section-card";
import { StatusPill } from "@/app/components/ui/status-pill";
import { workRequest } from "../work/_lib/work-client";
import {
  ANONYMITY_LABELS,
  EMPTY_DRAFT,
  EMPTY_QUESTION,
  KIND_LABELS,
  QUESTION_TYPE_LABELS,
  STATUS_LABELS,
  buildAnswers,
  buildSurveyPayload,
  draftFromSurvey,
  type Anonymity,
  type AnswerDraft,
  type AudienceOptions,
  type ManagedSurvey,
  type MySurvey,
  type QuestionResult,
  type QuestionType,
  type Results,
  type SurveyDraft,
  type SurveyForm,
  type SurveyKind,
  type SurveyStatus,
} from "./surveys-lib";

type Tone = "good" | "warning" | "danger" | "muted";
const TONE: Record<SurveyStatus, Tone> = { DRAFT: "muted", OPEN: "good", CLOSED: "muted" };
const NO_OPTIONS: AudienceOptions = { departments: [], teams: [], roles: [] };

/**
 * The surveys addressed to you, with the statement of whether your identity is kept shown before you
 * answer; for HR the place to write, open, close and remind, and once a survey is closed to read its
 * combined results. Nobody's individual answers are shown to anyone, and a number below the minimum
 * respondent count is never shown.
 */
export function SurveysBoard({ canManage, canSeeResults }: { canManage: boolean; canSeeResults: boolean }) {
  const [mine, setMine] = useState<MySurvey[] | null>(null);
  const [managed, setManaged] = useState<ManagedSurvey[] | null>(null);
  const [options, setOptions] = useState<AudienceOptions>(NO_OPTIONS);
  const [minimum, setMinimum] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [answering, setAnswering] = useState<string | null>(null);
  const [editing, setEditing] = useState<ManagedSurvey | "new" | null>(null);
  const [resultsFor, setResultsFor] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setMine((await workRequest<{ items: MySurvey[] }>("surveys", "/mine")).items);
      if (canManage) {
        setManaged((await workRequest<{ items: ManagedSurvey[] }>("surveys", "/manage")).items);
        setOptions(await workRequest<AudienceOptions>("surveys", "/audience-options"));
        setMinimum((await workRequest<{ minRespondents: number }>("surveys", "/settings")).minRespondents);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    }
  }, [canManage]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-on-mount; the state is set after the await
    void load();
  }, [load]);

  const act = async (path: string, done?: (body: { reminded?: number }) => string) => {
    setError(null);
    setNotice(null);
    try {
      const body = await workRequest<{ reminded?: number }>("surveys", path, { method: "POST", body: {} });
      if (done) setNotice(done(body));
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    }
  };

  const openEditor = async (id: string) => {
    try {
      setEditing(await workRequest<ManagedSurvey>("surveys", `/manage/${id}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    }
  };

  const mineColumns: DataTableColumn<MySurvey>[] = [
    { key: "title", header: "Survey", sortable: true, sortAccessor: (s) => s.title, searchAccessor: (s) => s.title, render: (s) => <span className="font-semibold">{s.title}</span> },
    { key: "kind", header: "Type", render: (s) => KIND_LABELS[s.kind] },
    { key: "privacy", header: "Your answers", render: (s) => ANONYMITY_LABELS[s.anonymity] },
    { key: "questions", header: "Questions", render: (s) => String(s.questionCount) },
    {
      key: "state",
      header: "State",
      render: (s) => <StatusPill tone={s.responded ? "muted" : "warning"}>{s.responded ? "Answered" : "To answer"}</StatusPill>,
    },
    {
      key: "actions",
      header: "Actions",
      render: (s) => (
        <Button onClick={() => setAnswering(s.id)} variant="secondary">
          {s.responded ? "View" : "Answer"}
        </Button>
      ),
    },
  ];

  const manageColumns: DataTableColumn<ManagedSurvey>[] = [
    { key: "title", header: "Survey", sortable: true, sortAccessor: (s) => s.title, searchAccessor: (s) => s.title, render: (s) => s.title },
    { key: "kind", header: "Type", render: (s) => KIND_LABELS[s.kind] },
    { key: "privacy", header: "Answers", render: (s) => ANONYMITY_LABELS[s.anonymity] },
    { key: "audience", header: "Invited", render: (s) => s.audiences.map((r) => r.label).join(", ") },
    {
      key: "responses",
      header: "Responded",
      render: (s) => (s.belowThreshold ? `Fewer than ${s.threshold}` : `${s.participated ?? 0} of ${s.invited}`),
    },
    { key: "status", header: "Status", render: (s) => <StatusPill tone={TONE[s.status]}>{STATUS_LABELS[s.status]}</StatusPill> },
    {
      key: "actions",
      header: "Actions",
      render: (s) => (
        <div className="flex flex-wrap gap-2">
          {s.status === "DRAFT" ? (
            <>
              <Button onClick={() => void openEditor(s.id)} variant="secondary">
                Edit
              </Button>
              <Button onClick={() => void act(`/${s.id}/open`)}>Open survey</Button>
            </>
          ) : null}
          {s.status === "OPEN" ? (
            <>
              <Button onClick={() => void act(`/${s.id}/remind`, (b) => `Reminder sent to ${b.reminded ?? 0} people who have not answered.`)} variant="secondary">
                Send reminder
              </Button>
              <Button onClick={() => void act(`/${s.id}/close`)}>Close survey</Button>
            </>
          ) : null}
          {s.status === "CLOSED" && canSeeResults ? (
            <Button onClick={() => setResultsFor(s.id)} variant="secondary">
              Results
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
      {error ? (
        <div className="grid gap-3" role="alert">
          <p className="text-sm text-danger">{error}</p>
          <div>
            <Button onClick={() => void load()} variant="secondary">
              Retry
            </Button>
          </div>
        </div>
      ) : null}
      {notice ? (
        <p className="text-sm text-foreground" role="status">
          {notice}
        </p>
      ) : null}

      <SectionCard title="For you">
        {mine ? (
          <DataTable
            columns={mineColumns}
            emptyState={<EmptyState description="" title="No surveys for you." />}
            entityLogicalName="surveys"
            getRowKey={(s) => s.id}
            rows={mine}
          />
        ) : !error ? (
          <div aria-busy="true" aria-label="Loading surveys" className="h-16 animate-pulse rounded-2xl bg-surface-strong" role="status" />
        ) : null}
      </SectionCard>

      {canManage ? (
        <SectionCard title="Manage surveys">
          <div className="grid min-w-0 gap-4">
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => setEditing("new")}>New survey</Button>
              <Button onClick={() => setSettingsOpen(true)} variant="secondary">
                Minimum respondents
              </Button>
            </div>
            {managed ? (
              <DataTable
                columns={manageColumns}
                emptyState={<EmptyState description="" title="No surveys yet." />}
                entityLogicalName="surveys-manage"
                getRowKey={(s) => s.id}
                rows={managed}
              />
            ) : null}
          </div>
        </SectionCard>
      ) : null}

      {answering ? (
        <AnswerDialog
          id={answering}
          onClose={() => setAnswering(null)}
          onDone={async () => {
            setAnswering(null);
            await load();
          }}
        />
      ) : null}

      {editing ? (
        <SurveyDialog
          existing={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onDone={async () => {
            setEditing(null);
            await load();
          }}
          options={options}
        />
      ) : null}

      {resultsFor ? <ResultsDialog id={resultsFor} onClose={() => setResultsFor(null)} /> : null}

      {settingsOpen && minimum !== null ? (
        <SettingsDialog
          current={minimum}
          onClose={() => setSettingsOpen(false)}
          onDone={async () => {
            setSettingsOpen(false);
            await load();
          }}
        />
      ) : null}
    </div>
  );
}

function AnswerDialog({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: () => Promise<void> }) {
  const [survey, setSurvey] = useState<SurveyForm | null>(null);
  const [drafts, setDrafts] = useState<AnswerDraft>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    workRequest<SurveyForm>("surveys", `/${id}`)
      .then((s) => live && setSurvey(s))
      .catch((e) => live && setError(e instanceof Error ? e.message : "The request failed."));
    return () => {
      live = false;
    };
  }, [id]);

  const submit = async () => {
    if (!survey) return;
    const built = buildAnswers(survey.questions, drafts);
    if (!built.ok) {
      setError(built.message);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await workRequest("surveys", `/${id}/respond`, { method: "POST", body: { answers: built.answers } });
      await onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setBusy(false);
    }
  };

  const set = (qid: string, value: string) => setDrafts((d) => ({ ...d, [qid]: value }));

  return (
    <Dialog
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} variant="secondary">
            {survey?.responded ? "Close" : "Cancel"}
          </Button>
          {survey && !survey.responded ? (
            <Button loading={busy} onClick={() => void submit()}>
              Submit answers
            </Button>
          ) : null}
        </>
      }
      onClose={onClose}
      open
      title={survey ? survey.title : "Survey"}
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        {survey ? (
          <>
            <p className="rounded-2xl border border-border p-3 text-sm" data-testid="identity-statement">
              {survey.statement}
            </p>
            {survey.description ? <p className="text-sm text-foreground">{survey.description}</p> : null}
            {survey.responded ? (
              survey.myAnswers ? (
                <ul className="grid gap-2">
                  {survey.questions.map((q) => (
                    <li className="rounded-2xl border border-border p-3 text-sm" key={q.id}>
                      <span className="font-semibold">{q.prompt}</span>
                      <span className="block">{String(survey.myAnswers?.[q.id] ?? "No answer")}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm">You have answered this survey.</p>
              )
            ) : (
              survey.questions.map((q) => {
                const label = `${q.position}. ${q.prompt}${q.required ? " (required)" : ""}`;
                if (q.type === "SCALE") {
                  return (
                    <SelectField
                      key={q.id}
                      label={label}
                      onChange={(v) => set(q.id, v)}
                      options={[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: String(n) }))}
                      value={drafts[q.id] ?? ""}
                    />
                  );
                }
                if (q.type === "CHOICE") {
                  return (
                    <SelectField
                      key={q.id}
                      label={label}
                      onChange={(v) => set(q.id, v)}
                      options={(q.options ?? []).map((o) => ({ value: o, label: o }))}
                      value={drafts[q.id] ?? ""}
                    />
                  );
                }
                return <TextAreaField key={q.id} label={label} onChange={(v) => set(q.id, v)} value={drafts[q.id] ?? ""} />;
              })
            )}
          </>
        ) : !error ? (
          <div aria-busy="true" aria-label="Loading the survey" className="h-16 animate-pulse rounded-2xl bg-surface-strong" role="status" />
        ) : null}
      </div>
    </Dialog>
  );
}

function SurveyDialog({
  existing,
  options,
  onClose,
  onDone,
}: {
  existing: ManagedSurvey | null;
  options: AudienceOptions;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const [draft, setDraft] = useState<SurveyDraft>(existing ? draftFromSurvey(existing) : EMPTY_DRAFT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (change: Partial<SurveyDraft>) => setDraft((d) => ({ ...d, ...change }));
  const setQuestion = (i: number, change: Partial<SurveyDraft["questions"][number]>) =>
    setDraft((d) => ({ ...d, questions: d.questions.map((q, j) => (j === i ? { ...q, ...change } : q)) }));
  const choices = (rows: Array<{ id: string; name: string }>) => rows.map((r) => ({ value: r.id, label: r.name }));

  const submit = async () => {
    const built = buildSurveyPayload(draft);
    if (!built.ok) {
      setError(built.message);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (existing) await workRequest("surveys", `/${existing.id}`, { method: "PATCH", body: built.payload });
      else await workRequest("surveys", "", { method: "POST", body: built.payload });
      await onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setBusy(false);
    }
  };

  const typeOptions = (Object.keys(QUESTION_TYPE_LABELS) as QuestionType[]).map((t) => ({ value: t, label: QUESTION_TYPE_LABELS[t] }));
  const kindOptions = (Object.keys(KIND_LABELS) as SurveyKind[]).map((k) => ({ value: k, label: KIND_LABELS[k] }));
  const modeOptions = (Object.keys(ANONYMITY_LABELS) as Anonymity[]).map((a) => ({ value: a, label: ANONYMITY_LABELS[a] }));

  return (
    <Dialog
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} variant="secondary">
            Cancel
          </Button>
          <Button loading={busy} onClick={() => void submit()}>
            Save draft
          </Button>
        </>
      }
      onClose={onClose}
      open
      title={existing ? "Edit survey" : "New survey"}
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <TextField label="Title" onChange={(v) => set({ title: v })} required value={draft.title} />
        <TextField label="Description" onChange={(v) => set({ description: v })} value={draft.description} />
        <SelectField label="Type" onChange={(v) => set({ kind: v as SurveyKind })} options={kindOptions} value={draft.kind} />
        <SelectField label="Answers are" onChange={(v) => set({ anonymity: v as Anonymity })} options={modeOptions} required value={draft.anonymity} />
        <CheckboxField checked={draft.collectDepartment} label="Break results down by department" onChange={(v) => set({ collectDepartment: v })} />
        <CheckboxField checked={draft.everyone} label="Invite everyone" onChange={(v) => set({ everyone: v })} />
        {draft.everyone ? null : (
          <>
            <MultiSelectField label="Departments" onChange={(v) => set({ departmentIds: v })} options={choices(options.departments)} value={draft.departmentIds} />
            <MultiSelectField label="Teams" onChange={(v) => set({ teamIds: v })} options={choices(options.teams)} value={draft.teamIds} />
            <MultiSelectField label="Roles" onChange={(v) => set({ roleIds: v })} options={choices(options.roles)} value={draft.roleIds} />
          </>
        )}
        {draft.questions.map((q, i) => (
          <fieldset className="grid gap-3 rounded-2xl border border-border p-3" key={i}>
            <legend className="px-1 text-sm font-semibold">{`Question ${i + 1}`}</legend>
            <TextField label={`Question ${i + 1} text`} onChange={(v) => setQuestion(i, { prompt: v })} value={q.prompt} />
            <SelectField label={`Question ${i + 1} type`} onChange={(v) => setQuestion(i, { type: v as QuestionType })} options={typeOptions} value={q.type} />
            {q.type === "CHOICE" ? <TextAreaField label={`Question ${i + 1} options, one per line`} onChange={(v) => setQuestion(i, { options: v })} value={q.options} /> : null}
            <CheckboxField checked={q.required} label={`Question ${i + 1} required`} onChange={(v) => setQuestion(i, { required: v })} />
            <div>
              <Button onClick={() => setDraft((d) => ({ ...d, questions: d.questions.filter((_, j) => j !== i) }))} variant="secondary">
                {`Remove question ${i + 1}`}
              </Button>
            </div>
          </fieldset>
        ))}
        <div>
          <Button onClick={() => setDraft((d) => ({ ...d, questions: [...d.questions, EMPTY_QUESTION] }))} variant="secondary">
            Add question
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function SettingsDialog({ current, onClose, onDone }: { current: number; onClose: () => void; onDone: () => Promise<void> }) {
  const [value, setValue] = useState<number | null>(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (value === null || value < 3 || value > 50) {
      setError("Enter a number from 3 to 50.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await workRequest("surveys", "/settings", { method: "PUT", body: { minRespondents: value } });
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
            Save
          </Button>
        </>
      }
      onClose={onClose}
      open
      title="Minimum respondents"
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <NumberField label="Minimum respondents" onChange={setValue} value={value} />
      </div>
    </Dialog>
  );
}

function ResultsDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const [results, setResults] = useState<Results | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    workRequest<Results>("surveys", `/${id}/results`)
      .then((r) => live && setResults(r))
      .catch((e) => live && setError(e instanceof Error ? e.message : "The request failed."));
    return () => {
      live = false;
    };
  }, [id]);

  return (
    <Dialog
      footer={
        <Button onClick={onClose} variant="secondary">
          Close
        </Button>
      }
      onClose={onClose}
      open
      title={results ? `Results: ${results.title}` : "Results"}
    >
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : results ? (
        results.released ? (
          <div className="grid gap-4">
            <p className="text-sm">{`${results.respondents} people responded. Groups smaller than ${results.threshold} are never shown.`}</p>
            {results.questions.map((q) => (
              <QuestionBlock key={q.id} question={q} threshold={results.threshold} />
            ))}
          </div>
        ) : (
          <p className="text-sm">{`Fewer than ${results.threshold} people responded, so no results are shown.`}</p>
        )
      ) : (
        <div aria-busy="true" aria-label="Loading results" className="h-16 animate-pulse rounded-2xl bg-surface-strong" role="status" />
      )}
    </Dialog>
  );
}

function StatsLine({ stats }: { stats: NonNullable<QuestionResult["stats"]> }) {
  if ("mean" in stats) {
    return (
      <span>
        {`Average ${stats.mean} from ${stats.n} answers. `}
        {Object.entries(stats.distribution)
          .map(([score, count]) => `${score}: ${count}`)
          .join(", ")}
      </span>
    );
  }
  return (
    <span>
      {`${stats.n} answers. `}
      {stats.counts.map((c) => `${c.option}: ${c.count}`).join(", ")}
    </span>
  );
}

function QuestionBlock({ question, threshold }: { question: QuestionResult; threshold: number }) {
  return (
    <section className="grid gap-2 rounded-2xl border border-border p-3 text-sm">
      <h4 className="font-semibold">{`${question.position}. ${question.prompt}`}</h4>
      {question.suppressed ? (
        <p>{`Fewer than ${threshold} people answered this question, so it is not shown.`}</p>
      ) : (
        <>
          {question.stats ? <StatsLine stats={question.stats} /> : null}
          {question.texts ? (
            <ul className="grid gap-1">
              {question.texts.map((t, i) => (
                <li className="whitespace-pre-wrap rounded-xl bg-surface-strong p-2" key={i}>
                  {t}
                </li>
              ))}
            </ul>
          ) : null}
          {question.groups?.length ? (
            <ul className="grid gap-1">
              {question.groups.map((g) => (
                <li key={g.department}>
                  <span className="font-semibold">{`${g.department}: `}</span>
                  <StatsLine stats={g.stats} />
                </li>
              ))}
              {question.otherGroups ? (
                <li>
                  <span className="font-semibold">Other departments: </span>
                  <StatsLine stats={question.otherGroups} />
                </li>
              ) : null}
            </ul>
          ) : null}
          {question.groupsSuppressed && !question.groups?.length ? <p>{`No department had ${threshold} or more answers.`}</p> : null}
        </>
      )}
    </section>
  );
}
