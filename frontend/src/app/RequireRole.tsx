import { useTranslation } from "react-i18next";
import { Outlet } from "react-router";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { useSession } from "@/features/auth/useSession";
import { canWrite, isSuperAdmin } from "./navigation";

// Screens reserved to ADMIN and SUPER_ADMIN (or SUPER_ADMIN only); the API enforces the same rule.
export function RequireRole({ superAdmin = false }: { superAdmin?: boolean }) {
  const { t } = useTranslation();
  const { user } = useSession();
  if (superAdmin ? isSuperAdmin(user.roles) : canWrite(user.roles)) return <Outlet />;
  return (
    <Alert className="max-w-prose">
      <AlertTitle>{t("errors.forbidden_title")}</AlertTitle>
      <AlertDescription>{t("errors.forbidden_body")}</AlertDescription>
    </Alert>
  );
}
