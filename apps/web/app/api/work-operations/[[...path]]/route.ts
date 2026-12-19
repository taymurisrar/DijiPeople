import { apiRequest, proxyApiJsonResponse } from "@/lib/server-api";
import { proxyErrorResponse } from "@/app/api/_lib/proxy-error";

/**
 * Proxy for the work-operations API (read only). The API is the authority: it
 * enforces the `work-items.read` permission, the work-management entitlement (work-intelligence for the forecast), tenant
 * scope and the caller's reach on every figure, so this only forwards the method,
 * path and query.
 */
type RouteContext = {
  params: Promise<{ path?: string[] }>;
};

export async function GET(request: Request, context: RouteContext) {
  const { path = [] } = await context.params;
  const targetPath = `/work-operations${path
    .map((segment) => `/${encodeURIComponent(segment)}`)
    .join("")}`;
  const query = new URL(request.url).searchParams.toString();

  try {
    const response = await apiRequest(
      query ? `${targetPath}?${query}` : targetPath,
      { method: request.method },
    );
    return proxyApiJsonResponse(response);
  } catch (error) {
    return proxyErrorResponse(error, "Unable to reach the operations center.");
  }
}
