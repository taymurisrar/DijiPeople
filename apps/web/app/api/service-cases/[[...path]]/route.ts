import { apiRequest, proxyApiFileResponse, proxyApiJsonResponse } from "@/lib/server-api";
import { proxyErrorResponse } from "@/app/api/_lib/proxy-error";

/**
 * Proxy for service cases (WP-13.S5). The API is the authority: it enforces the service-cases.*
 * permissions, queue membership and tenant scope, so this only forwards the method, path, query and
 * body. A multipart body (a case file) is forwarded as form data and a file download is streamed back.
 */
type RouteContext = {
  params: Promise<{ path?: string[] }>;
};

async function proxy(request: Request, context: RouteContext) {
  const { path = [] } = await context.params;
  const targetPath = `/service-cases${path
    .map((segment) => `/${encodeURIComponent(segment)}`)
    .join("")}`;
  const query = new URL(request.url).searchParams.toString();
  const isUpload = (request.headers.get("content-type") ?? "").startsWith("multipart/form-data");
  const isDownload = request.method === "GET" && path.includes("attachments");

  try {
    const response = await apiRequest(
      query ? `${targetPath}?${query}` : targetPath,
      {
        method: request.method,
        body:
          request.method === "GET" || request.method === "HEAD"
            ? undefined
            : isUpload
              ? await request.formData()
              : await request.text(),
      },
    );
    return isDownload ? proxyApiFileResponse(response) : proxyApiJsonResponse(response);
  } catch (error) {
    return proxyErrorResponse(error, "Unable to reach service cases.");
  }
}

export async function GET(request: Request, context: RouteContext) {
  return proxy(request, context);
}

export async function POST(request: Request, context: RouteContext) {
  return proxy(request, context);
}

export async function PUT(request: Request, context: RouteContext) {
  return proxy(request, context);
}

export async function PATCH(request: Request, context: RouteContext) {
  return proxy(request, context);
}
