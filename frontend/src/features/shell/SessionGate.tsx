import { useQuery } from "@tanstack/react-query";
import { useSyncExternalStore, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "@/api/client";
import { meQuery } from "@/api/me";
import { initAuth, login, logout, sessionExpired } from "@/auth/keycloak";
import { SessionStateScreen } from "./SessionStateScreen";
import { ShellSkeleton } from "./ShellSkeleton";

/** ECR-002: renders the app only once Keycloak and GET /me agree the session is usable. */
export function SessionGate({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const expired = useSyncExternalStore(sessionExpired.subscribe, sessionExpired.get);
  const auth = useQuery({ queryKey: ["auth"], queryFn: initAuth, retry: false, staleTime: Infinity });
  const me = useQuery({ ...meQuery, enabled: auth.isSuccess });

  if (expired) {
    return (
      <SessionStateScreen
        title={t("session.expired_title")}
        text={t("session.expired_text")}
        action={{ label: t("session.login_again"), onClick: () => void login() }}
      />
    );
  }
  if (auth.isPending) return <SessionStateScreen title={t("session.connecting")} />;
  if (auth.isError) {
    return (
      <SessionStateScreen
        title={t("session.auth_unreachable_title")}
        text={t("session.auth_unreachable_text")}
        action={{ label: t("common.retry"), onClick: () => void auth.refetch() }}
      />
    );
  }
  if (me.isPending) return <ShellSkeleton />;
  const forbidden = me.isError ? me.error instanceof ApiError && me.error.status === 403 : me.data.role === null;
  if (forbidden) {
    const username = me.data?.username ?? String(auth.data.tokenParsed?.preferred_username ?? "");
    return (
      <SessionStateScreen
        title={t("session.forbidden_title")}
        text={t("session.forbidden_text", { username })}
        action={{ label: t("session.logout"), onClick: () => void logout() }}
      />
    );
  }
  if (me.isError) {
    return (
      <SessionStateScreen
        title={t("session.api_unreachable_title")}
        text={t("session.api_unreachable_text")}
        action={{ label: t("common.retry"), onClick: () => void me.refetch() }}
      />
    );
  }
  return children;
}
