import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ApiRequestError, apiRequestJson } from "@/lib/server-api";
import { AccessDeniedState } from "@/app/(authenticated)/_components/access-denied-state";
import {
  EmployeeListResponse,
  EmployeeProfile,
} from "@/app/(authenticated)/employees/types";
import { EmployeeDraftForm } from "../../_components/employee-draft-form";

type DraftSourceLabels = {
  application: string | null;
  candidate: string | null;
  job: string | null;
};

type EmployeeDraftPageProps = {
  params: Promise<{
    employeeId: string;
  }>;
};

export default async function EmployeeDraftPage({
  params,
}: EmployeeDraftPageProps) {
  const { employeeId } = await params;

  let employee: EmployeeProfile;
  let managers: EmployeeListResponse;
  let sourceLabels: DraftSourceLabels | null;

  try {
    [employee, managers, sourceLabels] = await Promise.all([
      apiRequestJson<EmployeeProfile>(`/employees/${employeeId}`),
      apiRequestJson<EmployeeListResponse>("/employees?pageSize=100"),
      // Optional read: a viewer without recruitment access still sees the draft.
      apiRequestJson<DraftSourceLabels>(
        `/applications/draft-employees/${employeeId}/source-labels`,
      ).catch(() => null),
    ]);
  } catch (error) {
    if (
      error instanceof ApiRequestError &&
      (error.status === 403 || error.status === 404)
    ) {
      return (
        <div className="grid gap-6">
          <AccessDeniedState
            description="This employee draft is outside your accessible business-unit scope."
            title="You cannot view this employee draft."
          />
        </div>
      );
    }

    throw error;
  }

  if (!employee) {
    notFound();
  }

  if (!employee.isDraftProfile) {
    redirect(`/employees/${employee.id}`);
  }

  return (
    <div className="grid gap-6">
      <section className="rounded-[24px] border border-border bg-surface p-6 shadow-sm">
        <p className="text-sm uppercase tracking-[0.18em] text-muted">
          Recruitment to Employee Draft
        </p>
        <h2 className="mt-3 text-3xl font-semibold text-foreground">
          {employee.fullName} - Draft Employee
        </h2>
        <p className="mt-2 max-w-3xl text-muted">
          This draft was generated automatically when the application moved to
          Hired. Complete these essentials before final onboarding conversion.
        </p>
        <div className="mt-4 flex flex-wrap gap-2 text-xs text-muted">
          {sourceLabels?.application ? (
            <span className="rounded-full border border-border bg-white px-3 py-1">
              Application: {sourceLabels.application}
            </span>
          ) : null}
          {sourceLabels?.candidate ? (
            <span className="rounded-full border border-border bg-white px-3 py-1">
              Candidate: {sourceLabels.candidate}
            </span>
          ) : null}
          {sourceLabels?.job ? (
            <span className="rounded-full border border-border bg-white px-3 py-1">
              Job: {sourceLabels.job}
            </span>
          ) : null}
        </div>
      </section>

      <EmployeeDraftForm employee={employee} managerOptions={managers.items} />

      <section className="rounded-[24px] border border-border bg-surface p-6 shadow-sm">
        <div className="flex flex-wrap gap-3">
          <Link
            className="rounded-2xl border border-border px-5 py-3 text-sm font-medium text-foreground transition hover:border-accent/30 hover:text-accent"
            href={`/employees/${employee.id}`}
          >
            Open full employee profile
          </Link>
          {employee.sourceCandidateId ? (
            <Link
              className="rounded-2xl border border-border px-5 py-3 text-sm font-medium text-foreground transition hover:border-accent/30 hover:text-accent"
              href={`/recruitment/candidates/${employee.sourceCandidateId}`}
            >
              Back to candidate
            </Link>
          ) : null}
        </div>
      </section>
    </div>
  );
}
