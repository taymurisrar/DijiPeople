import { apiRequest, proxyApiJsonResponse } from "@/lib/server-api";
import { proxyErrorResponse } from "@/app/api/_lib/proxy-error";

/**
 * Proxy for a project's template, WBS and closure routes
 * (`/projects/:id/apply-template`, `wbs`, `closure/...`). The API is the
 * authority on permission, plan entitlement and scope; this only forwards.
 */
type RouteContext = {
  params: Promise<{ projectId: string; path: string[] }>;
};

async function proxy(request: Request, context: RouteContext) {
  const { projectId, path } = await context.params;
  const targetPath = `/projects/${encodeURIComponent(projectId)}${path
    .map((segment) => `/${encodeURIComponent(segment)}`)
    .join("")}`;

  try {
    const response = await apiRequest(targetPath, {
      method: request.method,
      body: request.method === "GET" ? undefined : await request.text(),
    });
    return proxyApiJsonResponse(response);
  } catch (error) {
    return proxyErrorResponse(error, "Unable to reach the project.");
  }
}

export async function GET(request: Request, context: RouteContext) {
  return proxy(request, context);
}

export async function POST(request: Request, context: RouteContext) {
  return proxy(request, context);
}
