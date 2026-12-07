import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ApiError } from "@/api/problems";
import { Button } from "@/components/ui/button";
import { useSession } from "@/features/auth/useSession";
import { canHandleAlerts, nextAction, useAlertAction, type Alert } from "./queries";

export function AlertStatusText({ status }: { status: string }) {
  const { t } = useTranslation();
  // alerts.status.NEW, .ACKNOWLEDGED, .RESOLVED
  return <>{t(`alerts.status.${status}`, { defaultValue: status })}</>;
}

export function AlertAction({ alert, primary = false }: { alert: Alert; primary?: boolean }) {
  const { t } = useTranslation();
  const { roles } = useSession().user;
  const mutation = useAlertAction();
  const action = nextAction(alert.status);
  if (!action || !canHandleAlerts(roles)) return null;
  const run = () => mutation.mutate({ alert, action }, {
    onSuccess: () => toast.success(t(`alerts.done.${action}`)),
    // The server detail says why (for example the alert was already resolved by someone else).
    onError: (error) => toast.error(error instanceof ApiError ? error.detail ?? error.title : t("errors.unexpected")),
  });
  return (
    <Button variant={primary ? "default" : "outline"} className="min-h-11" onClick={run} disabled={mutation.isPending}>
      {/* alerts.actions.acknowledge, .resolve; alerts.done.acknowledge, .resolve */}
      {t(`alerts.actions.${action}`)}
    </Button>
  );
}
