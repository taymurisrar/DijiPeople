import { INLINE_ERROR_HANDLING_HEADERS } from "@/lib/api-error";
import { messageFromErrorBody } from "./work-items";

/** A refusal from the API, with the HTTP status so a screen can tell 403 from the rest. */
export class WorkRequestError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "WorkRequestError";
    this.status = status;
  }
}

/**
 * One call into the thin `/api/work-items`, `/api/work-queues` or
 * `/api/work-blockers` proxy. The API is the authority on permission and scope;
 * a failure surfaces as its own message.
 */
export async function workRequest<T>(
  resource:
    | "work-items"
    | "work-queues"
    | "work-blockers"
    | "work-downtime"
    | "work-assets"
    | "access-requests"
    | "access-resources"
    | "access-provisioning"
    | "clearance"
    | "work-asset-reports"
    | "work-asset-schedules"
    | "work-incidents"
    | "work-quality"
    | "work-duties"
    | "work-meetings"
    | "work-decisions"
    | "work-discussions"
    | "work-digests"
    | "work-roster"
    | "work-open-shifts"
    | "work-shift-swaps"
    | "work-utilization"
    | "work-dashboards"
    | "work-operations"
    | "labor-rates"
    | "work-labor-cost"
    | "work-planning"
    | "work-retainers"
    | "work-retainer-setup"
    | "employee-skills"
    | "skills"
    | "skill-requirements"
    | "training-courses"
    | "training-assignments"
    | "training-quizzes"
    | "qualifications"
    | "development"
    | "competencies"
    | "kpi"
    | "hiring-requisitions"
    | "announcements"
    | "policy-acknowledgements"
    | "service-catalog"
    | "service-cases"
    | "knowledge"
    | "surveys"
    | "training-rules"
    | "certifications"
    | "certification-types"
    | "contributions"
    | "daily-updates",
  path: string,
  init: {
    method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
    body?: unknown;
    /**
     * For an optional or background read whose refusal the screen already degrades on: opts out
     * of the global blocking error modal (see INLINE_ERROR_HANDLING_HEADERS in lib/api-error).
     */
    inline?: boolean;
  } = {},
): Promise<T> {
  const response = await fetch(`/api/${resource}${path}`, {
    method: init.method ?? "GET",
    cache: "no-store",
    headers: {
      ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(init.inline ? INLINE_ERROR_HANDLING_HEADERS : {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new WorkRequestError(
      messageFromErrorBody(
        body,
        response.status === 403
          ? "You do not have permission to do that."
          : "The request failed. Try again.",
      ),
      response.status,
    );
  }
  return body as T;
}
