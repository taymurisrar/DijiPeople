import {
  messageFromErrorBody,
} from "../../work/_lib/work-items";
import { WorkRequestError } from "../../work/_lib/work-client";

/**
 * One call into the thin `/api/project-templates` or
 * `/api/projects/:id/lifecycle/...` proxy. The API is the authority on
 * permission, plan and scope; a refusal surfaces as its own message.
 */
export async function lifecycleRequest<T>(
  url: string,
  init: { method?: "GET" | "POST" | "PATCH"; body?: unknown } = {},
): Promise<T> {
  const response = await fetch(url, {
    method: init.method ?? "GET",
    cache: "no-store",
    headers:
      init.body === undefined ? undefined : { "Content-Type": "application/json" },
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

export const projectLifecycleUrl = (projectId: string, path: string) =>
  `/api/projects/${encodeURIComponent(projectId)}/lifecycle/${path}`;
