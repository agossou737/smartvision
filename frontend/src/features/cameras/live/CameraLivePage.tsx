import { ChevronLeftIcon, CircleAlertIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useParams, useSearchParams } from "react-router";
import { ApiError } from "@/api/client";
import { useMe } from "@/api/me";
import type { StreamKind } from "@/api/whep";
import { PageTitle } from "@/components/PageTitle";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { CameraNotFound } from "../CameraFormPage";
import { useCamera } from "../useCameras";
import { WhepPlayer } from "./WhepPlayer";

/** ECR-005: a camera live, annotated (`?stream=ai`, the default) or raw (`?stream=raw`). */
export function CameraLivePage() {
  const { t } = useTranslation();
  const { canManageCameras } = useMe();
  const params = useParams();
  const id = /^[1-9]\d{0,15}$/.test(params.id ?? "") ? Number(params.id) : null;
  const camera = useCamera(id);
  const [search, setSearch] = useSearchParams();
  const stream: StreamKind = search.get("stream") === "raw" ? "raw" : "ai";

  if (id === null || (camera.error instanceof ApiError && camera.error.status === 404)) return <CameraNotFound />;
  if (camera.isError) return <LoadError onRetry={() => void camera.refetch()} />;
  if (camera.isPending) return <LiveSkeleton />;

  const { name, code, isEnabled, values } = camera.data;
  return (
    <>
      <div className="flex flex-col gap-2">
        <Link to="/cameras" className="inline-flex min-h-11 w-fit items-center gap-1 text-sm text-primary underline-offset-4 hover:underline md:min-h-0">
          <ChevronLeftIcon aria-hidden="true" className="size-4" />
          {t("cameras.live.back")}
        </Link>
        <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
          <div className="flex flex-col gap-1">
            <PageTitle>{name}</PageTitle>
            <p className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:gap-4">
              <code className="font-mono text-sm break-all">{code}</code>
              {values.location && <small className="text-sm text-muted-foreground">{values.location}</small>}
            </p>
          </div>
          {canManageCameras && (
            <Button asChild variant="outline" className="min-h-11 w-fit md:min-h-8">
              <Link to={`/cameras/${id}/edit`}>{t("cameras.live.edit")}</Link>
            </Button>
          )}
        </div>
      </div>
      <WhepPlayer
        cameraId={id}
        cameraName={name}
        enabled={isEnabled}
        canManage={canManageCameras}
        stream={stream}
        onStreamChange={(next) => setSearch({ stream: next }, { replace: true })}
        onDenied={camera.refetch}
      />
    </>
  );
}

function LoadError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <>
      <PageTitle>{t("cameras.live.title_loading")}</PageTitle>
      <Alert variant="destructive" className="max-w-2xl">
        <CircleAlertIcon aria-hidden="true" />
        <AlertTitle>{t("cameras.live.load_error")}</AlertTitle>
        <AlertDescription className="pt-2">
          <Button variant="outline" className="min-h-11 md:min-h-8" onClick={onRetry}>
            {t("common.retry")}
          </Button>
        </AlertDescription>
      </Alert>
    </>
  );
}

function LiveSkeleton() {
  const { t } = useTranslation();
  return (
    <>
      <PageTitle className="sr-only">{t("cameras.live.title_loading")}</PageTitle>
      <div role="status" className="flex flex-col gap-4 lg:flex-1">
        <span className="sr-only">{t("cameras.live.loading")}</span>
        <Skeleton className="h-8 w-64 max-w-full" />
        <Skeleton className="h-5 w-40" />
        <Skeleton className="aspect-video w-full lg:aspect-auto lg:min-h-80 lg:flex-1" />
      </div>
    </>
  );
}
