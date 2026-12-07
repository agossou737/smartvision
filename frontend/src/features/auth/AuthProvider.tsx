import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { setTokenSource } from "@/api/client";
import { AccessDenied } from "./AccessDenied";
import { initOptions, keycloak } from "./keycloak";
import { ROLES, SessionContext, type Role, type Session } from "./useSession";

let started: Promise<Session> | undefined;

// keycloak.init may run only once per page, StrictMode mounts twice.
function startSession(): Promise<Session> {
  started ??= keycloak.init(initOptions).then(() => {
    const claims = keycloak.tokenParsed ?? {};
    const granted = (claims.realm_access?.roles ?? []).filter((role): role is Role => (ROLES as readonly string[]).includes(role));
    const username = String(claims.preferred_username ?? claims.sub ?? "");
    const session: Session = {
      user: { username, displayName: String(claims.name ?? username), roles: granted },
      async token() {
        try {
          await keycloak.updateToken(30);
        } catch (error) {
          void keycloak.login();
          throw error;
        }
        return keycloak.token as string;
      },
      logout: () => void keycloak.logout({ redirectUri: window.location.origin }),
    };
    setTokenSource(session.token);
    return session;
  });
  return started;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [session, setSession] = useState<Session | "loading" | "error">("loading");

  useEffect(() => {
    startSession().then(setSession, () => setSession("error"));
  }, []);

  if (session === "loading") return <p className="p-6 text-muted-foreground" role="status">{t("common.auth.loading")}</p>;
  if (session === "error") {
    return (
      <main className="mx-auto max-w-prose p-6">
        <Alert variant="destructive">
          <AlertTitle>{t("common.auth.error_title")}</AlertTitle>
          <AlertDescription>{t("common.auth.error_body")}</AlertDescription>
        </Alert>
        <Button className="mt-4 min-h-11" onClick={() => window.location.reload()}>{t("common.retry")}</Button>
      </main>
    );
  }
  if (session.user.roles.length === 0) return <AccessDenied onLogout={session.logout} />;
  return <SessionContext value={session}>{children}</SessionContext>;
}
