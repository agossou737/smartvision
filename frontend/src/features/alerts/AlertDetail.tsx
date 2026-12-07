import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";
import { QueryError } from "@/components/QueryError";
import { Skeleton } from "@/components/ui/skeleton";
import { useCameras } from "@/features/cameras/queries";
import { AlertAction, AlertStatusText } from "./AlertActions";
import { useAlert } from "./queries";

// No capture block yet: snapshot_path is produced by the engine from phase 10 on.
export function AlertDetail() {
  const { t, i18n } = useTranslation();
  const alertId = Number(useParams().alertId);
  const alert = useAlert(alertId);
  const cameras = useCameras();
  const dateTime = new Intl.DateTimeFormat(i18n.language, { dateStyle: "short", timeStyle: "medium" });
  const when = (value?: string | null) => (value ? dateTime.format(new Date(value)) : t("alerts.detail.never"));

  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <Link to="/alerts" className="inline-flex min-h-11 items-center self-start text-sm text-muted-foreground underline-offset-4 hover:underline">{t("alerts.back")}</Link>
      {alert.isPending && <Skeleton className="h-48 w-full" role="status" aria-label={t("common.loading")} />}
      {alert.isError && <QueryError error={alert.error} onRetry={() => void alert.refetch()} />}
      {alert.data === null && <h1 className="font-heading text-2xl font-semibold">{t("alerts.detail.not_found")}</h1>}
      {alert.data && (
        <>
          <h1 className="font-heading text-2xl font-semibold">{t(`alerts.types.${alert.data.alert_type}`, { defaultValue: alert.data.description ?? alert.data.alert_type })}</h1>
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            <div><dt className="text-muted-foreground">{t("alerts.columns.status")}</dt><dd><AlertStatusText status={alert.data.status} /></dd></div>
            <div><dt className="text-muted-foreground">{t("alerts.columns.camera")}</dt><dd>{cameras.data?.items.find((item) => item.id === alert.data!.camera_id)?.name ?? t("alerts.camera_fallback", { id: alert.data.camera_id })}</dd></div>
            <div><dt className="text-muted-foreground">{t("alerts.columns.raised_at")}</dt><dd className="font-mono">{when(alert.data.raised_at)}</dd></div>
            <div><dt className="text-muted-foreground">{t("alerts.detail.acknowledged_at")}</dt><dd className="font-mono">{when(alert.data.acknowledged_at)}</dd></div>
            <div><dt className="text-muted-foreground">{t("alerts.detail.resolved_at")}</dt><dd className="font-mono">{when(alert.data.resolved_at)}</dd></div>
            {alert.data.description && <div className="sm:col-span-2"><dt className="text-muted-foreground">{t("alerts.detail.description")}</dt><dd>{alert.data.description}</dd></div>}
          </dl>
          {alert.data.session_id && <Link to={`/history/${alert.data.session_id}`} className="inline-flex min-h-11 items-center self-start underline-offset-4 hover:underline">{t("alerts.detail.vehicle")}</Link>}
          <div><AlertAction alert={alert.data} primary /></div>
        </>
      )}
    </div>
  );
}
