import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { QueryError } from "@/components/QueryError";
import { canWrite } from "@/app/navigation";
import { useSession } from "@/features/auth/useSession";
import { CameraActions } from "./CameraActions";
import { CameraStatus } from "./CameraStatus";
import { CameraThumbnail } from "./CameraThumbnail";
import { useCameras, type Camera } from "./queries";

function sourceLabel(t: TFunction, camera: Camera) {
  return camera.source_type === "FILE" ? t("cameras.source.FILE") : camera.host ?? t("cameras.source.RTSP");
}

export function CamerasPage() {
  const { t } = useTranslation();
  const { user } = useSession();
  const writer = canWrite(user.roles);
  const [params, setParams] = useSearchParams();
  const cursor = params.get("cursor") ?? undefined;
  const cameras = useCameras({ cursor });
  const items = cameras.data?.items ?? [];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-2xl font-semibold">
          {t("cameras.title")}
          {cameras.data && <span className="ml-3 font-mono text-base font-normal text-muted-foreground">{t("cameras.count", { count: items.length })}</span>}
        </h1>
        {writer && items.length > 0 && <Button asChild className="min-h-11"><Link to="/cameras/new">{t("cameras.add")}</Link></Button>}
      </div>

      {cameras.isPending && (
        <div className="flex flex-col gap-2" role="status" aria-label={t("common.loading")}>
          {[0, 1, 2].map((row) => <Skeleton key={row} className="h-16 w-full" />)}
        </div>
      )}
      {cameras.isError && <QueryError error={cameras.error} onRetry={() => void cameras.refetch()} />}
      {cameras.isSuccess && items.length === 0 && (
        <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed p-6">
          <p>{t(writer ? "cameras.empty_writer" : "cameras.empty_reader")}</p>
          {writer && <Button asChild className="min-h-11"><Link to="/cameras/new">{t("cameras.add")}</Link></Button>}
        </div>
      )}

      {items.length > 0 && (
        <>
          <div className="hidden md:block">
            <Table>
              <TableHeader className="sticky top-0 bg-background">
                <TableRow>
                  <TableHead className="w-28">{t("cameras.columns.image")}</TableHead>
                  <TableHead>{t("cameras.columns.name")}</TableHead>
                  <TableHead className="hidden lg:table-cell">{t("cameras.columns.location")}</TableHead>
                  <TableHead className="hidden lg:table-cell">{t("cameras.columns.source")}</TableHead>
                  <TableHead>{t("cameras.columns.status")}</TableHead>
                  {writer && <TableHead><span className="sr-only">{t("cameras.columns.actions")}</span></TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((camera) => (
                  <TableRow key={camera.id}>
                    <TableCell><CameraThumbnail cameraId={camera.id} name={camera.name} /></TableCell>
                    <TableCell>
                      <div className="font-medium">{camera.name}</div>
                      <div className="font-mono text-xs text-muted-foreground">{camera.code}</div>
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">{camera.location ?? ""}</TableCell>
                    <TableCell className="hidden font-mono text-sm lg:table-cell">{sourceLabel(t, camera)}</TableCell>
                    <TableCell><CameraStatus camera={camera} /></TableCell>
                    {writer && <TableCell className="text-right"><CameraActions camera={camera} /></TableCell>}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <ul className="flex flex-col gap-3 md:hidden">
            {items.map((camera) => (
              <li key={camera.id} className="flex gap-3 rounded-lg border p-3">
                <div className="w-28 shrink-0"><CameraThumbnail cameraId={camera.id} name={camera.name} /></div>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="truncate font-medium">{camera.name}</span>
                  <span className="truncate text-sm text-muted-foreground">{camera.location ?? sourceLabel(t, camera)}</span>
                  <CameraStatus camera={camera} />
                </div>
                {writer && <CameraActions camera={camera} />}
              </li>
            ))}
          </ul>
        </>
      )}

      {(cursor || cameras.data?.next_cursor) && (
        <div className="flex gap-2">
          {cursor && <Button variant="outline" className="min-h-11" onClick={() => setParams({})}>{t("common.first_page")}</Button>}
          {cameras.data?.next_cursor && (
            <Button variant="outline" className="min-h-11" onClick={() => setParams({ cursor: cameras.data.next_cursor! })}>{t("common.next_page")}</Button>
          )}
        </div>
      )}
    </div>
  );
}
