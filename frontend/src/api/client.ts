import createClient, { type Middleware } from "openapi-fetch";
import { z } from "zod";
import { getToken } from "@/auth/keycloak";
import type { paths } from "./schema";

export class ApiError extends Error {
  readonly status: number;
  readonly title: string;
  readonly detail: string | undefined;
  /** Field name (without the `body.` prefix) to the rule it broke. */
  readonly fieldErrors: Record<string, string>;

  constructor(status: number, title: string, detail: string | undefined, fieldErrors: Record<string, string>) {
    super(title);
    this.status = status;
    this.title = title;
    this.detail = detail;
    this.fieldErrors = fieldErrors;
  }
}

const problem = z.object({
  title: z.string().optional(),
  detail: z.string().optional(),
  errors: z.array(z.object({ field: z.string(), rule: z.string() })).optional(),
});

async function toApiError(response: Response): Promise<ApiError> {
  const isProblem = response.headers.get("content-type")?.includes("application/problem+json") ?? false;
  const parsed = isProblem ? problem.safeParse(await response.json().catch(() => null)) : undefined;
  const body: z.infer<typeof problem> = parsed?.success ? parsed.data : {};
  const fieldErrors = Object.fromEntries((body.errors ?? []).map((e) => [e.field.replace(/^body\./, ""), e.rule]));
  return new ApiError(response.status, body.title ?? response.statusText, body.detail, fieldErrors);
}

const auth: Middleware = {
  async onRequest({ request }) {
    request.headers.set("Authorization", `Bearer ${await getToken()}`);
    return request;
  },
  async onResponse({ response }) {
    if (!response.ok) throw await toApiError(response);
    return response;
  },
};

// fetch is looked up per call so tests can stub it
export const client = createClient<paths>({ baseUrl: import.meta.env.VITE_API_URL, fetch: (request) => fetch(request) });
client.use(auth);

/** Default TanStack Query retry: a 4xx answer will not change on retry, a network error or a 5xx may. */
export const retryUnlessClientError = (failureCount: number, error: Error) =>
  !(error instanceof ApiError && error.status >= 400 && error.status < 500) && failureCount < 2;
