import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";
import { QueryError } from "@/components/QueryError";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useCameras } from "@/features/cameras/queries";
import { useLiveStore } from "@/features/live-state/useLiveStore";
import { AlertAction, AlertStatusText } from "./AlertActions";
import { ALERT_STATUSES, useAlerts, type AlertFilters } from "./queries";
import { useOpenAlertsCount } from "./useOpenAlertsCount";

const ALL = "all";

export function AlertsPage() {
  const { t, i18n } = useTranslation();
  const [params, setParams] = useSearchParams();
  const filters: AlertFilters = {
    status: (params.get("status") ?? undefined) as AlertFilters["status"],
    camera_id: params.get("camera_id") ? Number(params.get("camera_id")) : undefined,
  };
  const alerts = useAlerts(filters);
  const openCount = useOpenAlertsCount();
  const cameras = useCameras();
  const cameraName = (id: number) => cameras.data?.items.find((item) => item.id === id)?.name ?? t("alerts.camera_fallback", { id });
  const cameraIds = cameras.data?.items.map((item) => item.id).join(",");
  // The hub sends ALERT_UPDATED only to sockets subscribed to the alert's camera.
  useEffect(() => {
    if (cameraIds !== undefined) useLiveStore.getState().watchCameras(cameraIds ? cameraIds.split(",").map(Number) : []);
  }, [cameraIds]);
  const dateTime = new Intl.DateTimeFormat(i18n.language, { dateStyle: "short", timeStyle: "short" });
  const rows = alerts.data?.pages.flatMap((page) => page.items) ?? [];
  const filtered = Boolean(filters.status || filters.camera_id);

  const setFilter = (key: "status" | "camera_id", value: string) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (value !== ALL) next.set(key, value);
      else next.delete(key);
      return next;
    }, { replace: true });

  const select = (key: "status" | "camera_id", items: { value: string; label: string }[]) => (
    <Field>
      <FieldLabel htmlFor={`filter-${key}`}>{t(`alerts.filters.${key}`)}</FieldLabel>
      <Select value={params.get(key) ?? ALL} onValueChange={(value) => setFilter(key, value)}>
        <SelectTrigger id={`filter-${key}`} className="min-h-11 w-full"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{t("alerts.filters.all")}</SelectItem>
          {items.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
        </SelectContent>
      </Select>
    </Field>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl font-semibold">{t("alerts.title")}</h1>
        <p className="text-lg"><span className="font-mono text-3xl font-semibold">{openCount}</span> {t("alerts.open_count", { count: openCount })}</p>
      </div>
      <search className="@container">
        <div className="grid max-w-2xl gap-3 @md:grid-cols-2">
          {select("status", ALERT_STATUSES.map((value) => ({ value, label: t(`alerts.status.${value}`) })))}
          {select("camera_id", cameras.data?.items.map((item) => ({ value: String(item.id), label: item.name })) ?? [])}
        </div>
      </search>
      {alerts.isPending && <Skeleton className="h-64 w-full" role="status" aria-label={t("common.loading")} />}
      {alerts.isError && <QueryError error={alerts.error} onRetry={() => void alerts.refetch()} />}
      {alerts.isSuccess && rows.length === 0 && (
        <div className="flex flex-col items-start gap-2">
          <p>{t(filtered ? "alerts.empty_filtered" : "alerts.empty")}</p>
          {filtered && <Button variant="outline" className="min-h-11" onClick={() => setParams(new URLSearchParams(), { replace: true })}>{t("alerts.reset")}</Button>}
        </div>
      )}
      {rows.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("alerts.columns.raised_at")}</TableHead>
              <TableHead>{t("alerts.columns.type")}</TableHead>
              <TableHead className="hidden md:table-cell">{t("alerts.columns.camera")}</TableHead>
              <TableHead>{t("alerts.columns.status")}</TableHead>
              <TableHead><span className="sr-only">{t("alerts.columns.actions")}</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id}>
                <TableCell className="font-mono">{dateTime.format(new Date(row.raised_at))}</TableCell>
                <TableCell className="whitespace-normal">
                  {/* alerts.types.RESTRICTED_ZONE_VIOLATION, .PARKED_OUTSIDE_SPACE */}
                  <Link to={`/alerts/${row.id}`} className="inline-flex min-h-11 items-center underline-offset-4 hover:underline">{t(`alerts.types.${row.alert_type}`, { defaultValue: row.description ?? row.alert_type })}</Link>
                </TableCell>
                <TableCell className="hidden md:table-cell">{cameraName(row.camera_id)}</TableCell>
                <TableCell><Badge variant={row.status === "NEW" ? "destructive" : row.status === "ACKNOWLEDGED" ? "secondary" : "outline"}><AlertStatusText status={row.status} /></Badge></TableCell>
                <TableCell className="text-right"><AlertAction alert={row} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {alerts.hasNextPage && (
        <Button variant="outline" className="min-h-11 self-start" onClick={() => void alerts.fetchNextPage()} disabled={alerts.isFetchingNextPage}>{t("alerts.load_more")}</Button>
      )}
    </div>
  );
}
