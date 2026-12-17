import { CircleAlertIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";
import type { CameraRow } from "@/api/mappers";
import { useMe } from "@/api/me";
import { PageTitle } from "@/components/PageTitle";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CameraActions } from "./CameraActions";
import { useCameras } from "./useCameras";

/** ECR-003: the cameras the user may see, a table from 768 px and cards below, with the cursor in the URL. */
export function CameraListPage() {
  const { t } = useTranslation();
  const { canManageCameras } = useMe();
  const [searchParams] = useSearchParams();
  const cursor = searchParams.get("cursor");
  const cameras = useCameras(cursor);
  const isEmpty = cameras.data?.rows.length === 0;

  return (
    <>
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <PageTitle>{t("cameras.title")}</PageTitle>
        {/* while the list is empty the empty state carries this action */}
        {canManageCameras && !isEmpty && <AddCameraButton />}
      </div>

      {cameras.isError && (
        <Alert variant="destructive">
          <CircleAlertIcon aria-hidden="true" />
          <AlertTitle>{t("cameras.load_error")}</AlertTitle>
          <AlertDescription className="pt-2">
            <Button variant="outline" className="min-h-11 md:min-h-8" onClick={() => void cameras.refetch()}>
              {t("common.retry")}
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {cameras.isPending && <ListSkeleton />}

      {isEmpty && <EmptyList canManage={canManageCameras} />}

      {cameras.data && !isEmpty && (
        <>
          <CameraTable rows={cameras.data.rows} canManage={canManageCameras} />
          <CameraCards rows={cameras.data.rows} canManage={canManageCameras} />
        </>
      )}

      {(cursor || cameras.data?.nextCursor) && (
        <nav aria-label={t("cameras.pagination.label")} className="flex flex-col gap-2 md:flex-row md:justify-end">
          {cursor && (
            <Button asChild variant="link" className="min-h-11 md:min-h-8">
              <Link to="/cameras">{t("cameras.pagination.first")}</Link>
            </Button>
          )}
          {cameras.data?.nextCursor && (
            <Button asChild variant="outline" className="min-h-11 md:min-h-8">
              <Link to={`/cameras?${new URLSearchParams({ cursor: cameras.data.nextCursor })}`}>
                {t("cameras.pagination.next")}
              </Link>
            </Button>
          )}
        </nav>
      )}
    </>
  );
}

function AddCameraButton() {
  const { t } = useTranslation();
  return (
    <Button asChild className="min-h-11 w-full md:min-h-8 md:w-auto">
      <Link to="/cameras/new">{t("cameras.add")}</Link>
    </Button>
  );
}

function EmptyList({ canManage }: { canManage: boolean }) {
  const { t } = useTranslation();
  const prefix = canManage ? "cameras.empty_writer" : "cameras.empty_reader";
  return (
    <Empty className="border">
      <EmptyHeader className="max-w-xl">
        {/* cameras.empty_writer.title, cameras.empty_writer.text, cameras.empty_reader.title, cameras.empty_reader.text */}
        <h2 className="text-xl font-medium">{t(`${prefix}.title`)}</h2>
        <EmptyDescription className="text-base">{t(`${prefix}.text`)}</EmptyDescription>
      </EmptyHeader>
      {canManage && <AddCameraButton />}
    </Empty>
  );
}

function ListSkeleton() {
  const { t } = useTranslation();
  return (
    <div role="status" className="flex flex-col gap-2">
      <span className="sr-only">{t("cameras.loading")}</span>
      {[0, 1, 2, 3, 4].map((line) => (
        <Skeleton key={line} className="h-32 w-full md:h-10" />
      ))}
    </div>
  );
}

function ActivationBadge({ enabled }: { enabled: boolean }) {
  const { t } = useTranslation();
  return enabled ? (
    <Badge variant="secondary">{t("cameras.enabled")}</Badge>
  ) : (
    <Badge variant="outline">{t("cameras.disabled")}</Badge>
  );
}

function SourceLabel({ camera }: { camera: CameraRow }) {
  return (
    <span className="flex flex-col">
      <span>{camera.sourceLabel}</span>
      {camera.host && <span className="font-mono text-sm break-all text-muted-foreground">{camera.host}</span>}
    </span>
  );
}

const liveLink = (camera: CameraRow) => `/cameras/${camera.id}/live`;

function CameraTable({ rows, canManage }: { rows: CameraRow[]; canManage: boolean }) {
  const { t } = useTranslation();
  return (
    // shortcut: below 1280 px the table may scroll sideways in its container, so its header sticks to the page only from xl
    <div className="hidden md:block xl:*:data-[slot=table-container]:overflow-visible">
      <Table>
        <TableCaption className="sr-only">{t("cameras.caption")}</TableCaption>
        <TableHeader className="bg-background xl:sticky xl:top-14 xl:z-1">
          <TableRow>
            <TableHead>{t("cameras.columns.code")}</TableHead>
            <TableHead>{t("cameras.columns.name")}</TableHead>
            <TableHead>{t("cameras.columns.source")}</TableHead>
            <TableHead>{t("cameras.columns.location")}</TableHead>
            <TableHead>{t("cameras.columns.activation")}</TableHead>
            {canManage && <TableHead className="text-right">{t("cameras.columns.actions")}</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((camera) => (
            <TableRow key={camera.id}>
              <TableCell className="font-mono text-sm whitespace-normal">{camera.code}</TableCell>
              <TableCell className="whitespace-normal">
                <Link to={liveLink(camera)} className="font-medium text-primary underline-offset-4 hover:underline">
                  {camera.name}
                </Link>
              </TableCell>
              <TableCell className="whitespace-normal">
                <SourceLabel camera={camera} />
              </TableCell>
              <TableCell className="whitespace-normal">{camera.location}</TableCell>
              <TableCell>
                <ActivationBadge enabled={camera.isEnabled} />
              </TableCell>
              {canManage && (
                <TableCell className="text-right">
                  <CameraActions camera={camera} />
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function CameraCards({ rows, canManage }: { rows: CameraRow[]; canManage: boolean }) {
  return (
    <ul className="flex flex-col gap-4 md:hidden">
      {rows.map((camera) => (
        <li key={camera.id}>
          <Card>
            <CardHeader>
              <p className="font-mono text-sm break-all">{camera.code}</p>
              <h2 className="text-xl font-medium">
                <Link to={liveLink(camera)} className="inline-flex min-h-11 items-center text-primary underline-offset-4 hover:underline">
                  {camera.name}
                </Link>
              </h2>
            </CardHeader>
            <CardContent className="flex flex-col gap-2 text-sm text-muted-foreground">
              <SourceLabel camera={camera} />
              {camera.location && <p>{camera.location}</p>}
              <div className="flex min-h-11 items-center justify-between">
                <ActivationBadge enabled={camera.isEnabled} />
                {canManage && <CameraActions camera={camera} />}
              </div>
            </CardContent>
          </Card>
        </li>
      ))}
    </ul>
  );
}
