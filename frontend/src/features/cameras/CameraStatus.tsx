import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import type { Camera } from "./queries";

// F6 statuses: ONLINE, OFFLINE, CONNECTING, ERROR; a disabled camera reads "Désactivée" whatever its last status.
const DOT: Record<string, string> = { ONLINE: "bg-state-parked", CONNECTING: "bg-state-stopped", ERROR: "bg-destructive", OFFLINE: "bg-muted-foreground" };

export function CameraStatus({ camera }: { camera: Pick<Camera, "status" | "is_enabled"> }) {
  const { t } = useTranslation();
  const key = camera.is_enabled ? camera.status : "DISABLED";
  return (
    <span className="inline-flex items-center gap-2 text-sm">
      <span aria-hidden className={cn("size-2 shrink-0 rounded-full", camera.is_enabled ? (DOT[key] ?? "bg-muted-foreground") : "bg-muted-foreground")} />
      {/* cameras.status.ONLINE, .OFFLINE, .CONNECTING, .ERROR, .DISABLED */}
      {t(`cameras.status.${key}`, { defaultValue: key })}
    </span>
  );
}

export function connectionTestText(t: TFunction, result: { ready: boolean; tracks: string[]; detail: string | null }) {
  if (result.ready) return t("cameras.test.ready", { tracks: result.tracks.join(", ") || t("cameras.test.no_track") });
  // cameras.test.detail.disabled, .not_configured, .no_stream
  const known: Record<string, string> = { "camera is disabled": "disabled", "stream not configured": "not_configured", "no stream received yet": "no_stream" };
  return t(`cameras.test.detail.${known[result.detail ?? ""] ?? "no_stream"}`);
}
