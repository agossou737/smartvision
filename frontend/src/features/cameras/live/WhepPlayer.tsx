import { type ReactNode, useEffect, useRef, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { type StreamKind, whepUrl } from "@/api/whep";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import { type PlayerState, usePlayerState } from "./usePlayerState";

type Props = {
  cameraId: number;
  cameraName: string;
  enabled: boolean;
  canManage: boolean;
  stream: StreamKind;
  onStreamChange: (stream: StreamKind) => void;
  /** Called once the read is refused, to reload the camera. */
  onDenied: () => void;
};

const subscribeFullscreen = (onChange: () => void) => {
  document.addEventListener("fullscreenchange", onChange);
  return () => document.removeEventListener("fullscreenchange", onChange);
};
const isFullscreen = () => Boolean(document.fullscreenElement);

/** ECR-005 player: the WHEP video with its states in the frame, the stream choice, the mode sentence and full screen. */
export function WhepPlayer({ cameraId, cameraName, enabled, canManage, stream, onStreamChange, onDenied }: Props) {
  const { t } = useTranslation();
  // RM-010: a disabled camera gets no WHEP request
  const player = usePlayerState(enabled ? whepUrl(cameraId, stream) : null);
  const fullscreen = useSyncExternalStore(subscribeFullscreen, isFullscreen);
  const container = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const isPlaying = player.state.kind === "playing";
  const isDenied = player.state.kind === "denied";

  useEffect(() => {
    if (video.current) video.current.srcObject = player.stream;
  }, [player.stream]);

  // a camera disabled or revoked during the session is refused too: its reloaded detail says which, in terms the user can act on
  useEffect(() => {
    if (isDenied) onDenied();
  }, [isDenied, onDenied]);

  const toggleFullscreen = () => {
    const change = document.fullscreenElement ? document.exitFullscreen() : container.current?.requestFullscreen();
    // a refused request (no user gesture, a frame without allowfullscreen) leaves the page as it is
    void change?.catch(() => undefined);
  };
  const announcements: Record<PlayerState["kind"], string> = {
    connecting: t("cameras.live.connecting"),
    playing: t("cameras.live.on_air"),
    unavailable: t("cameras.live.unavailable.title"),
    // its own role="alert" says it
    denied: "",
    lost: t("cameras.live.lost.title"),
    disabled: t("cameras.live.disabled.title"),
  };

  return (
    <div
      ref={container}
      data-fullscreen={fullscreen || undefined}
      className="group flex flex-col gap-3 bg-background data-fullscreen:p-4 lg:flex-1"
    >
      <div className="relative flex aspect-video w-full items-center justify-center rounded-lg bg-muted group-data-fullscreen:aspect-auto group-data-fullscreen:flex-1 lg:aspect-auto lg:min-h-80 lg:flex-1">
        <video
          ref={video}
          muted
          autoPlay
          playsInline
          aria-label={t(`cameras.live.video_label.${stream}`, { name: cameraName })}
          onPlaying={player.playing}
          className={cn("absolute inset-0 size-full object-contain", !isPlaying && "invisible")}
        />
        {/* always mounted and fed once per state kind, so a retry is not announced again */}
        <p role="status" className="sr-only">
          {announcements[player.announced]}
        </p>
        <div className={isPlaying ? "absolute top-3 left-3" : "w-full"}>
          <StreamState
            key={player.state.kind}
            state={player.state}
            stream={stream}
            canManage={canManage}
            onRetry={player.retry}
            onShowRaw={() => onStreamChange("raw")}
          />
        </div>
      </div>

      <div className="flex flex-col gap-3 md:flex-row md:items-center md:gap-4">
        <ToggleGroup
          type="single"
          variant="outline"
          spacing={0}
          value={stream}
          onValueChange={(value) => (value === "ai" || value === "raw") && onStreamChange(value)}
          aria-label={t("cameras.live.stream_label")}
          className="w-full md:w-fit"
        >
          <ToggleGroupItem value="ai" className="min-h-11 flex-1 px-4 md:min-h-8 md:flex-none">
            {t("cameras.live.streams.ai")}
          </ToggleGroupItem>
          <ToggleGroupItem value="raw" className="min-h-11 flex-1 px-4 md:min-h-8 md:flex-none">
            {t("cameras.live.streams.raw")}
          </ToggleGroupItem>
        </ToggleGroup>
        {/* cameras.live.mode.ai, cameras.live.mode.raw */}
        <p className="text-sm text-muted-foreground md:flex-1">{t(`cameras.live.mode.${stream}`)}</p>
        {document.fullscreenEnabled && (
          <Button variant="outline" className="min-h-11 w-full md:min-h-8 md:w-auto" onClick={toggleFullscreen}>
            {t(fullscreen ? "cameras.live.exit_fullscreen" : "cameras.live.fullscreen")}
          </Button>
        )}
      </div>
    </div>
  );
}

type StateProps = {
  state: PlayerState;
  stream: StreamKind;
  canManage: boolean;
  onRetry: () => void;
  onShowRaw: () => void;
};

/** The state shown in the player frame (ui.md, ECR-005 table): one at a time, with its title and its actions. */
function StreamState({ state, stream, canManage, onRetry, onShowRaw }: StateProps) {
  const { t } = useTranslation();
  const button = "min-h-11 md:min-h-8";
  const backToList = (
    <Button asChild variant="outline" className={button}>
      <Link to="/cameras">{t("cameras.form.back")}</Link>
    </Button>
  );

  switch (state.kind) {
    case "playing":
      return <Badge>{t("cameras.live.on_air")}</Badge>;
    case "connecting":
      return (
        <div className="flex min-h-40 items-center justify-center">
          <Skeleton className="absolute inset-0 rounded-none" />
          <p className="relative text-sm text-muted-foreground">{t("cameras.live.connecting")}</p>
        </div>
      );
    case "unavailable":
      return (
        <Panel title={t("cameras.live.unavailable.title")}>
          {/* cameras.live.unavailable.text.ai, cameras.live.unavailable.text.raw */}
          <p>{t(`cameras.live.unavailable.text.${stream}`)}</p>
          <p className="text-sm text-muted-foreground">{t("cameras.live.unavailable.auto_retry")}</p>
          <Actions>
            <Button className={button} onClick={onRetry}>
              {t("cameras.live.unavailable.retry")}
            </Button>
            {stream === "ai" && (
              <Button variant="outline" className={button} onClick={onShowRaw}>
                {t("cameras.live.unavailable.show_raw")}
              </Button>
            )}
          </Actions>
        </Panel>
      );
    case "denied":
      return (
        <div role="alert">
          <Panel title={t("cameras.live.denied.title")}>
            <p>{t("cameras.live.denied.text")}</p>
            <Actions>{backToList}</Actions>
          </Panel>
        </div>
      );
    case "lost":
      return (
        <Panel title={t("cameras.live.lost.title")}>
          <p>{t("cameras.live.lost.countdown", { count: state.seconds })}</p>
          <Actions>
            <Button className={button} onClick={onRetry}>
              {t("cameras.live.lost.retry_now")}
            </Button>
          </Actions>
        </Panel>
      );
    case "disabled":
      return (
        <Panel title={t("cameras.live.disabled.title")}>
          <p>{t("cameras.live.disabled.text")}</p>
          {canManage && <p>{t("cameras.live.disabled.writer")}</p>}
          <Actions>{backToList}</Actions>
        </Panel>
      );
  }
}

// Left-aligned on purpose: the messages run over two lines, which centred text should not (section 0, check 8).
function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-xl flex-col items-start gap-3 p-6">
      <h2 className="text-xl font-semibold">{title}</h2>
      {children}
    </div>
  );
}

function Actions({ children }: { children: ReactNode }) {
  return <div className="flex w-full flex-col gap-2 pt-2 sm:w-auto sm:flex-row">{children}</div>;
}
