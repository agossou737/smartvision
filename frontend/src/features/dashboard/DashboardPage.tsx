import { useQueries, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";
import { api, unwrap } from "@/api/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { QueryError } from "@/components/QueryError";
import { canWrite } from "@/app/navigation";
import { useSession } from "@/features/auth/useSession";
import { CameraStatus } from "@/features/cameras/CameraStatus";
import { useCameras, type Camera } from "@/features/cameras/queries";
import type { Space, Zone } from "@/features/zones/queries";
import { SpacesMap, type CameraLayout } from "./SpacesMap";
import { summarizeSpaces } from "./summary";

const ALL = "all";
// Space states change on engine events, which reach the browser from phase 10 on; until then poll.
const SPACES_REFRESH_MS = 30_000;

export function DashboardPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const cameras = useCameras();
  const all = cameras.data?.items ?? [];
  const selected = params.get("camera");
  const shown = selected ? all.filter((camera) => String(camera.id) === selected) : all;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-2xl font-semibold">{t("dashboard.title")}</h1>
        {all.length > 1 && (
          <Select value={selected ?? ALL} onValueChange={(value) => setParams(value === ALL ? {} : { camera: value })}>
            <SelectTrigger className="min-h-11 min-w-56" aria-label={t("dashboard.camera_filter")}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t("dashboard.all_cameras")}</SelectItem>
              {all.map((camera) => <SelectItem key={camera.id} value={String(camera.id)}>{camera.name}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
      </div>
      {cameras.isPending && <Skeleton className="h-64 w-full" role="status" aria-label={t("common.loading")} />}
      {cameras.isError && <QueryError error={cameras.error} onRetry={() => void cameras.refetch()} />}
      {cameras.isSuccess && <SpacesCard cameras={shown} />}
      <div className="grid items-start gap-6 lg:grid-cols-3">
        <AlertsCard cameras={all} />
        {cameras.isSuccess && <CamerasCard cameras={shown} />}
      </div>
    </div>
  );
}

function SpacesCard({ cameras }: { cameras: Camera[] }) {
  const { t, i18n } = useTranslation();
  const { user } = useSession();
  const layoutOf = (camera: Camera) => [
    { queryKey: ["cameras", camera.id, "spaces"], queryFn: () => unwrap(api.GET("/api/v1/cameras/{camera_id}/spaces", { params: { path: { camera_id: camera.id } } })) as Promise<Space[]>, refetchInterval: SPACES_REFRESH_MS },
    { queryKey: ["cameras", camera.id, "zones"], queryFn: () => unwrap(api.GET("/api/v1/cameras/{camera_id}/zones", { params: { path: { camera_id: camera.id } } })) as Promise<Zone[]> },
  ];
  const results = useQueries({ queries: cameras.flatMap(layoutOf) });
  const failed = results.find((result) => result.isError);
  const pending = results.some((result) => result.isPending);
  const layouts: CameraLayout[] = cameras.map((camera, index) => ({
    camera,
    spaces: (results[index * 2].data as Space[] | undefined) ?? [],
    zones: (results[index * 2 + 1].data as Zone[] | undefined) ?? [],
  }));
  const summary = summarizeSpaces(layouts.flatMap((layout) => layout.spaces));
  const updatedAt = Math.max(0, ...results.map((result) => result.dataUpdatedAt));
  const percent = new Intl.NumberFormat(i18n.language, { style: "percent", maximumFractionDigits: 0 });
  const time = new Intl.DateTimeFormat(i18n.language, { hour: "2-digit", minute: "2-digit", second: "2-digit" });

  return (
    <section aria-labelledby="free-title" className="flex flex-col gap-6 rounded-lg border p-5">
      <h2 id="free-title" className="sr-only">{t("dashboard.free_title")}</h2>
      {failed && <QueryError error={failed.error} onRetry={() => results.forEach((result) => result.isError && void result.refetch())} />}
      {pending && <Skeleton className="h-32 w-full" />}
      {!pending && summary.total === 0 && (
        <div className="flex flex-col items-start gap-3">
          <p>{t("dashboard.no_spaces")}</p>
          {canWrite(user.roles) && (
            <Button asChild variant="outline" className="min-h-11">
              <Link to={cameras[0] ? `/cameras/${cameras[0].id}/zones` : "/cameras"}>{t("dashboard.open_editor")}</Link>
            </Button>
          )}
        </div>
      )}
      {!pending && summary.total > 0 && (
        <>
          <div className="flex flex-wrap items-baseline gap-x-6 gap-y-2">
            <p className="text-xl">
              <span className="font-mono text-5xl font-medium">{summary.free}</span> {t("dashboard.free_of")} <span className="font-mono">{summary.total}</span>
            </p>
            <p className="text-muted-foreground">
              {t("dashboard.occupied_rate", { rate: percent.format(summary.occupancyRate) })}
              {updatedAt > 0 && <>, {t("dashboard.updated_at")} <span className="font-mono">{time.format(updatedAt)}</span></>}
            </p>
          </div>
          <SpacesMap layouts={layouts} />
        </>
      )}
    </section>
  );
}

function AlertsCard({ cameras }: { cameras: Camera[] }) {
  const { t, i18n } = useTranslation();
  const alerts = useQuery({
    queryKey: ["alerts", "dashboard"],
    queryFn: async () => {
      const [fresh, taken] = await Promise.all((["NEW", "ACKNOWLEDGED"] as const).map((status) =>
        unwrap(api.GET("/api/v1/alerts", { params: { query: { status, limit: 3 } } }))));
      return [...fresh.items, ...taken.items].sort((a, b) => b.raised_at.localeCompare(a.raised_at)).slice(0, 3);
    },
  });
  const time = new Intl.DateTimeFormat(i18n.language, { hour: "2-digit", minute: "2-digit" });
  const cameraName = (id: number) => cameras.find((camera) => camera.id === id)?.name ?? `#${id}`;
  return (
    <section aria-labelledby="alerts-title" className="flex flex-col gap-3 rounded-lg border p-5 lg:col-span-2">
      <div className="flex items-center justify-between gap-2">
        <h2 id="alerts-title" className="font-heading font-semibold">{t("dashboard.alerts.title")}</h2>
        <Link to="/alerts" className="inline-flex min-h-11 items-center text-sm underline-offset-4 hover:underline">{t("dashboard.alerts.all")}</Link>
      </div>
      {alerts.isPending && <Skeleton className="h-24 w-full" />}
      {alerts.isError && <QueryError error={alerts.error} onRetry={() => void alerts.refetch()} />}
      {alerts.data?.length === 0 && <p className="text-sm text-muted-foreground">{t("dashboard.alerts.none")}</p>}
      {alerts.data && alerts.data.length > 0 && (
        <ul className="flex flex-col divide-y">
          {alerts.data.map((alert) => (
            <li key={alert.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm">
              <time className="font-mono text-muted-foreground" dateTime={alert.raised_at}>{time.format(new Date(alert.raised_at))}</time>
              {/* alerts.types.<alert_type>, filled by the alerts screen */}
              <span className="min-w-0 flex-1">{t(`alerts.types.${alert.alert_type}`, { defaultValue: alert.description ?? alert.alert_type })}</span>
              <span className="text-muted-foreground">{cameraName(alert.camera_id)}</span>
              {/* dashboard.alerts.status.NEW, .ACKNOWLEDGED */}
              <Badge variant={alert.status === "NEW" ? "destructive" : "secondary"}>{t(`dashboard.alerts.status.${alert.status}`)}</Badge>
              <Link to={`/alerts/${alert.id}`} className="inline-flex min-h-11 items-center underline-offset-4 hover:underline">{t("dashboard.alerts.open")}</Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function CamerasCard({ cameras }: { cameras: Camera[] }) {
  const { t } = useTranslation();
  const online = cameras.filter((camera) => camera.is_enabled && camera.status === "ONLINE").length;
  return (
    <section aria-labelledby="cams-title" className="flex flex-col gap-3 rounded-lg border p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 id="cams-title" className="font-heading font-semibold">{t("dashboard.cameras.title")}</h2>
        <span className="font-mono text-sm text-muted-foreground">{t("dashboard.cameras.online", { online, total: cameras.length })}</span>
      </div>
      {cameras.length === 0 && <p className="text-sm text-muted-foreground">{t("dashboard.cameras.none")}</p>}
      <ul className="flex flex-col gap-1">
        {cameras.map((camera) => (
          <li key={camera.id} className="flex items-center justify-between gap-2">
            <Link to={`/live/${camera.id}`} className="inline-flex min-h-11 min-w-0 items-center truncate underline-offset-4 hover:underline">{camera.name}</Link>
            <CameraStatus camera={camera} />
          </li>
        ))}
      </ul>
    </section>
  );
}
