import i18n from "@/i18n";

type ProblemBody = { title?: unknown; detail?: unknown; errors?: unknown };

export class ApiError extends Error {
  readonly status: number;
  readonly title: string;
  readonly detail?: string;
  readonly fieldErrors: Record<string, string>;

  constructor(init: { status: number; title: string; detail?: string; fieldErrors?: Record<string, string> }) {
    super(init.detail ?? init.title);
    this.name = "ApiError";
    this.status = init.status;
    this.title = init.title;
    this.detail = init.detail;
    this.fieldErrors = init.fieldErrors ?? {};
  }
}

// RFC 9457 problem details from the backend; anything else (a proxy page, an empty body) gets a translated title.
export function toApiError(response: Response, body: unknown): ApiError {
  const problem: ProblemBody = typeof body === "object" && body !== null ? body : {};
  const fieldErrors: Record<string, string> = {};
  if (Array.isArray(problem.errors)) {
    for (const item of problem.errors) {
      if (typeof item?.field === "string" && typeof item?.message === "string") fieldErrors[item.field] = item.message;
    }
  }
  const fallback = response.status >= 500 ? "errors.unavailable" : "errors.unexpected";
  return new ApiError({
    status: response.status,
    title: typeof problem.title === "string" ? problem.title : i18n.t(fallback),
    detail: typeof problem.detail === "string" ? problem.detail : undefined,
    fieldErrors,
  });
}
