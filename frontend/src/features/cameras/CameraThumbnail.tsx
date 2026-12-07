import { useTranslation } from "react-i18next";
import { Skeleton } from "@/components/ui/skeleton";
import { useSnapshot } from "./queries";

const LIST_REFRESH_MS = 30_000;

export function CameraThumbnail({ cameraId, name }: { cameraId: number; name: string }) {
  const { t } = useTranslation();
  const { url, state } = useSnapshot(cameraId, LIST_REFRESH_MS);
  if (state === "loading") return <Skeleton className="aspect-video w-full" />;
  if (!url) {
    return <div className="flex aspect-video w-full items-center justify-center rounded-md bg-muted text-xs text-muted-foreground">{t("cameras.no_image")}</div>;
  }
  return <img src={url} alt={t("cameras.thumbnail_alt", { name })} className="aspect-video w-full rounded-md object-cover" />;
}
