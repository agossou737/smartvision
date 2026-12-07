import createClient from "openapi-fetch";
import i18n from "@/i18n";
import { ApiError, toApiError } from "./problems";
import type { paths } from "./schema";

let tokenSource: () => Promise<string> = () => Promise.reject(new Error("no session"));

// The AuthProvider registers the session's token(); the token stays in Keycloak's memory, never in storage.
export function setTokenSource(source: () => Promise<string>) {
  tokenSource = source;
}

// fetch is looked up per call so test interceptors installed after import still apply.
export const api = createClient<paths>({ baseUrl: window.location.origin, fetch: (request) => globalThis.fetch(request) });

api.use({
  async onRequest({ request }) {
    let token: string;
    try {
      token = await tokenSource();
    } catch {
      throw new ApiError({ status: 401, title: i18n.t("errors.session_expired") });
    }
    request.headers.set("Authorization", `Bearer ${token}`);
    return request;
  },
});

type Result<T> = { data?: T; error?: unknown; response: Response };

export async function unwrap<T>(call: Promise<Result<T>>): Promise<T> {
  let result: Result<T>;
  try {
    result = await call;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError({ status: 0, title: i18n.t("errors.network") });
  }
  if (!result.response.ok) throw toApiError(result.response, result.error);
  return result.data as T;
}
