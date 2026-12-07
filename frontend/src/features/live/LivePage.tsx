import { Maximize } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { QueryError } from "@/components/QueryError";
import { CameraStatus } from "@/features/cameras/CameraStatus";
import { useCameras, type Camera } from "@/features/cameras/queries";
import { useSpaces } from "@/features/zones/queries";
import { cn } from "@/lib/utils";
import { EventFeed } from "./EventFeed";
import { STATE_DOT, VEHICLE_STATES } from "./states";
import { VideoPlayer } from "./VideoPlayer";

const GRID_SIZE = 4;

function fullscreen(cameraId: number) {
  void document.getElementById(`player-${cameraId}`)?.requestFullscreen?.();
}

export function LivePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { cameraId: param } = useParams();
  const [params, setParams] = useSearchParams();
  const grid = params.get("layout") === "grid";
  const cameras = useCameras();
  const items = cameras.data?.items ?? [];
  const requested = items.find((camera) => String(camera.id) === param);
  // A camera id the list does not hold is gone or no longer granted: say so instead of playing another one.
  const selected = param && !grid ? requested : requested ?? items[0];
  const shown = grid ? items.slice(0, GRID_SIZE) : selected ? [selected] : [];

  if (cameras.isPending) return <Skeleton className="aspect-video w-full" role="status" aria-label={t("common.loading")} />;
  if (cameras.isError) return <QueryError error={cameras.error} onRetry={() => void cameras.refetch()} />;
  if (param && !grid && !requested) {
    return (
      <div className="flex flex-col gap-3">
        <h1 className="font-heading text-2xl font-semibold">{t("live.inaccessible_title")}</h1>
        <p>{t("live.inaccessible_body")} <Link to="/live" className="underline">{t("live.to_live")}</Link></p>
      </div>
    );
  }
  if (!selected) {
    return (
      <div className="flex flex-col gap-3">
        <h1 className="font-heading text-2xl font-semibold">{t("live.title")}</h1>
        <p>{t("live.no_camera")} <Link to="/cameras" className="underline">{t("live.to_cameras")}</Link></p>
      </div>
    );
  }

  const layout = (next: "single" | "grid") => setParams(next === "grid" ? { layout: "grid" } : {});

  return (
    <div className="flex flex-col gap-4">
      <h1 className="sr-only">{t("live.heading", { name: grid ? t("live.grid") : selected.name })}</h1>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {!grid && (
            <>
              <Select value={String(selected.id)} onValueChange={(id) => navigate(`/live/${id}`)}>
                <SelectTrigger className="min-h-11 min-w-56" aria-label={t("live.camera")}><SelectValue /></SelectTrigger>
                <SelectContent>{items.map((camera) => <SelectItem key={camera.id} value={String(camera.id)}>{camera.name}</SelectItem>)}</SelectContent>
              </Select>
              <CameraStatus camera={selected} />
            </>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <div role="group" aria-label={t("live.layout")} className="flex">
            <Button variant={grid ? "outline" : "default"} className="min-h-11 rounded-r-none" aria-pressed={!grid} onClick={() => layout("single")}>{t("live.single")}</Button>
            <Button variant={grid ? "default" : "outline"} className="min-h-11 rounded-l-none" aria-pressed={grid} onClick={() => layout("grid")}>{t("live.grid")}</Button>
          </div>
          {!grid && <Button variant="outline" className="min-h-11" onClick={() => fullscreen(selected.id)}><Maximize aria-hidden />{t("live.fullscreen")}</Button>}
        </div>
      </div>

      {grid ? (
        <div className="grid gap-3 md:grid-cols-2">
          {shown.map((camera) => (
            <section key={camera.id} aria-label={t("live.video_of", { name: camera.name })} className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <Link to={`/live/${camera.id}`} className="inline-flex min-h-11 items-center truncate font-medium underline-offset-4 hover:underline">{camera.name}</Link>
                <Button variant="ghost" className="min-h-11 min-w-11" aria-label={t("live.fullscreen_of", { name: camera.name })} onClick={() => fullscreen(camera.id)}><Maximize aria-hidden /></Button>
              </div>
              <VideoPlayer cameraId={camera.id} cameraName={camera.name} enabled={camera.is_enabled} />
            </section>
          ))}
          <Legend />
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-3">
          <section aria-label={t("live.video_of", { name: selected.name })} className="flex flex-col gap-2 lg:col-span-2">
            <VideoPlayer cameraId={selected.id} cameraName={selected.name} enabled={selected.is_enabled} />
            <Legend />
          </section>
          <Rail camera={selected} />
        </div>
      )}
    </div>
  );
}

function Legend() {
  const { t } = useTranslation();
  return (
    <ul aria-label={t("live.legend")} className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground md:col-span-2">
      {VEHICLE_STATES.map((state) => (
        <li key={state} className="inline-flex items-center gap-2">
          <span aria-hidden className={cn("size-2 rounded-full", STATE_DOT[state])} />
          {t(`live.states_title.${state}`)}
        </li>
      ))}
    </ul>
  );
}

function Rail({ camera }: { camera: Camera }) {
  const { t } = useTranslation();
  const spaces = useSpaces(camera.id);
  const count = (status: string) => spaces.data?.filter((space) => space.status === status).length ?? 0;
  return (
    <aside className="flex flex-col gap-4">
      <section aria-labelledby="spaces-title" className="rounded-lg border p-4">
        <h2 id="spaces-title" className="font-heading font-semibold">{t("live.spaces.title")}</h2>
        {spaces.isError && <QueryError error={spaces.error} onRetry={() => void spaces.refetch()} />}
        {spaces.isPending && <Skeleton className="mt-3 h-12 w-full" />}
        {spaces.data && spaces.data.length === 0 && <p className="mt-2 text-sm text-muted-foreground">{t("live.spaces.none")}</p>}
        {spaces.data && spaces.data.length > 0 && (
          <dl className="mt-3 grid grid-cols-3 gap-2">
            {(["FREE", "OCCUPIED", "UNAVAILABLE"] as const).map((status) => (
              <div key={status}>
                {/* live.spaces.FREE, .OCCUPIED, .UNAVAILABLE */}
                <dt className="text-sm text-muted-foreground">{t(`live.spaces.${status}`)}</dt>
                <dd className="font-mono text-2xl">{count(status)}</dd>
              </div>
            ))}
          </dl>
        )}
      </section>
      <section aria-labelledby="feed-title" className="rounded-lg border p-4">
        <div className="flex items-center justify-between">
          <h2 id="feed-title" className="font-heading font-semibold">{t("live.feed.title")}</h2>
          <Link to={`/history?camera_id=${camera.id}`} className="inline-flex min-h-11 items-center text-sm underline-offset-4 hover:underline">{t("live.feed.history")}</Link>
        </div>
        <EventFeed cameraId={camera.id} />
      </section>
    </aside>
  );
}
