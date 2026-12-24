"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/app/components/ui/button";
import { SectionCard } from "@/app/components/ui/section-card";
import { TrainingQuizCard } from "./training-quiz-card";
import { StatusPill } from "@/app/components/ui/status-pill";
import {
  TRAINING_CONTENT_KIND_LABELS,
  type TrainingCourseDetail,
  type TrainingVersion,
} from "../_lib/training";
import { workRequest } from "../_lib/work-client";
import {
  TrainingDialogs,
  type TrainingOptions,
  type TrainingPending,
} from "./training-dialogs";

function VersionCard({
  actions,
  isCurrent,
  version,
}: {
  actions?: React.ReactNode;
  isCurrent: boolean;
  version: TrainingVersion;
}) {
  return (
    <SectionCard title={`Version ${version.versionNumber}: ${version.title}`}>
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <StatusPill tone={version.status === "PUBLISHED" ? "good" : "warning"}>
            {version.status === "PUBLISHED" ? "Published" : "Draft"}
          </StatusPill>
          {isCurrent ? <StatusPill tone="info">Current</StatusPill> : null}
          {version.durationMinutes ? (
            <span className="text-sm">{`${version.durationMinutes} minutes`}</span>
          ) : null}
        </div>
        {version.summary ? <p className="text-sm text-foreground">{version.summary}</p> : null}
        {version.content.length ? (
          <ol className="grid gap-1 text-sm text-foreground">
            {version.content.map((item) => (
              <li key={item.id}>
                {`${item.position}. ${item.title} (${TRAINING_CONTENT_KIND_LABELS[item.kind]}`}
                {item.documentName ? `: ${item.documentName}` : ""}
                {")"}
                {item.url ? (
                  <>
                    {" "}
                    <a
                      className="text-accent underline"
                      href={item.url}
                      rel="noopener noreferrer"
                      target="_blank"
                    >
                      {`Open ${item.title}`}
                    </a>
                  </>
                ) : null}
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-sm">No content yet.</p>
        )}
        {version.skillOutcomes.length ? (
          <p className="text-sm text-foreground">
            {`Teaches: ${version.skillOutcomes.map((s) => `${s.skillName} (level ${s.targetRank})`).join(", ")}`}
          </p>
        ) : null}
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </div>
    </SectionCard>
  );
}

/**
 * One course with its versions. A manager sees every version and can edit the draft, publish
 * it, start a new version or archive; anyone else sees the current published version only.
 */
export function TrainingCourseDetailView({
  courseId,
  options,
}: {
  courseId: string;
  options: TrainingOptions;
}) {
  const [data, setData] = useState<TrainingCourseDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<TrainingPending | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(
        await workRequest<TrainingCourseDetail>(
          "training-courses",
          `/${encodeURIComponent(courseId)}`,
        ),
      );
    } catch (e) {
      setData(null);
      setError(e instanceof Error ? e.message : "The request failed.");
    }
  }, [courseId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-on-mount; the state is set after the await
    void load();
  }, [load]);

  if (error) {
    return (
      <div className="grid gap-3" role="alert">
        <p className="text-sm text-danger">{error}</p>
        <div>
          <Button onClick={() => void load()} variant="secondary">
            Retry
          </Button>
        </div>
      </div>
    );
  }
  if (!data) {
    return (
      <div
        aria-busy="true"
        aria-label="Loading course"
        className="h-24 animate-pulse rounded-[24px] bg-surface-strong"
        role="status"
      />
    );
  }

  const { course, versions, canManage } = data;
  const hasDraft = versions.some((v) => v.status === "DRAFT");

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
      {canManage ? (
        <div className="flex flex-wrap items-center gap-3">
          {course.isArchived ? <StatusPill tone="muted">Archived</StatusPill> : null}
          {course.isArchived ? null : (
            <Button
              disabled={hasDraft}
              onClick={() => setPending({ kind: "newVersion", courseId: course.id })}
              variant="outline"
            >
              New version
            </Button>
          )}
          <Button onClick={() => setPending({ kind: "archive", course })} variant="outline">
            {course.isArchived ? "Restore course" : "Archive course"}
          </Button>
        </div>
      ) : null}
      {versions.map((version) => (
        <VersionCard
          actions={
            canManage && version.status === "DRAFT" && !course.isArchived ? (
              <>
                <Button
                  onClick={() => setPending({ kind: "edit", courseId: course.id, version })}
                  size="xs"
                  variant="outline"
                >
                  {`Edit draft ${version.versionNumber}`}
                </Button>
                <Button
                  onClick={() => setPending({ kind: "publish", courseId: course.id, version })}
                  size="xs"
                >
                  {`Publish version ${version.versionNumber}`}
                </Button>
              </>
            ) : undefined
          }
          isCurrent={course.publishedVersion?.id === version.id}
          key={version.id}
          version={version}
        />
      ))}
      {canManage ? <TrainingQuizCard courseId={course.id} /> : null}
      <TrainingDialogs
        onClose={() => setPending(null)}
        onDone={() => {
          setPending(null);
          void load();
        }}
        options={options}
        pending={pending}
      />
    </div>
  );
}
