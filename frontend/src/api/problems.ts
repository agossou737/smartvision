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
      // FastAPI locations arrive as "body.<field>"; a model validator reports "body" alone.
      if (typeof item?.field === "string" && typeof item?.message === "string") fieldErrors[item.field.replace(/^body\./, "")] = item.message;
    }
  }
  const fallback = response.status >= 500 ? "errors.unavailable" : "errors.unexpected";
  return new ApiError({
    status: response.status,
    // The backend's titles are English reason phrases; the person reads a French one, the detail stays as sent.
    // errors.status.400, .401, .403, .404, .409, .422, .503
    title: i18n.t(`errors.status.${response.status}`, { defaultValue: i18n.t(fallback) }),
    detail: typeof problem.detail === "string" ? problem.detail : undefined,
    fieldErrors,
  });
}

// Title and server detail of any failure, for a toast or an inline message.
export function describeProblem(error: unknown): { title: string; description?: string } {
  if (error instanceof ApiError) return { title: error.title, description: error.detail };
  return { title: i18n.t("errors.unexpected") };
}

// A 4xx answer will not change on retry: show it now instead of after three backoffs.
export const retryUnlessRefused = (failureCount: number, error: unknown) =>
  !(error instanceof ApiError && error.status >= 400 && error.status < 500) && failureCount < 3;
