import { apiRequest, proxyApiJsonResponse } from "@/lib/server-api";
import { proxyErrorResponse } from "@/app/api/_lib/proxy-error";

/**
 * Proxy for the work-planning API (project budget burn and the delivery forecast).
 * The API is the authority: it enforces projects.read, the people reach, the
 * work-intelligence entitlement and tenant scope on every route, so this only
 * forwards the method, path and query. Both routes are reads.
 */
type RouteContext = {
  params: Promise<{ path?: string[] }>;
};

export async function GET(request: Request, context: RouteContext) {
  const { path = [] } = await context.params;
  const targetPath = `/work-planning${path
    .map((segment) => `/${encodeURIComponent(segment)}`)
    .join("")}`;
  const query = new URL(request.url).searchParams.toString();

  try {
    const response = await apiRequest(
      query ? `${targetPath}?${query}` : targetPath,
      { method: "GET" },
    );
    return proxyApiJsonResponse(response);
  } catch (error) {
    return proxyErrorResponse(error, "Unable to reach project planning.");
  }
}
