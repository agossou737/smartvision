import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { useSession } from "@/features/auth/useSession";
import { startHls } from "./hls";
import { startWhep, StreamUnavailable } from "./whep";

type PlayerState = "connecting" | "playing" | "waiting-stream" | "forbidden" | "failed";

const RETRY_MS = 5000;
const HLS_TOKEN_REFRESH_MS = 30_000;

// Humans only ever read the annotated stream cam_<id>_ai (phase 8).
export function VideoPlayer({ cameraId, cameraName, enabled = true }: { cameraId: number; cameraName: string; enabled?: boolean }) {
  const { t } = useTranslation();
  const { token } = useSession();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<PlayerState>("connecting");
  const [transport, setTransport] = useState<"webrtc" | "hls">("webrtc");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    const video = videoRef.current!;
    let cancelled = false;
    let session: { close(): void } | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let refresh: ReturnType<typeof setInterval> | undefined;

    const unavailable = (error: unknown) => {
      if (!(error instanceof StreamUnavailable)) return false;
      if (error.kind === "forbidden") setState("forbidden");
      else {
        setState("waiting-stream");
        retry = setTimeout(() => setAttempt((count) => count + 1), RETRY_MS);
      }
      return true;
    };
    // A stream that stops after playing (worker restarted, publisher gone) goes back to waiting and retries.
    const ended = () => {
      if (cancelled) return;
      session?.close();
      session = undefined;
      clearInterval(refresh);
      setState("waiting-stream");
      retry = setTimeout(() => setAttempt((count) => count + 1), RETRY_MS);
    };
    const playing = (opened: { close(): void }, kind: "webrtc" | "hls") => {
      if (cancelled) return opened.close();
      session = opened;
      setTransport(kind);
      setState("playing");
    };

    void (async () => {
      setState("connecting");
      let current: string;
      try {
        current = await token();
      } catch {
        if (!cancelled) setState("failed");
        return;
      }
      if (cancelled) return;
      try {
        playing(await startWhep(`/stream/cam_${cameraId}_ai/whep`, current, video, ended), "webrtc");
      } catch (error) {
        if (cancelled || unavailable(error)) return;
        // WebRTC blocked (UDP filtered, no ICE path): HLS over the same origin, a few seconds behind.
        let latest = current;
        refresh = setInterval(() => void token().then((fresh) => (latest = fresh), () => {}), HLS_TOKEN_REFRESH_MS);
        try {
          playing(await startHls(`/hls/cam_${cameraId}_ai/index.m3u8`, () => latest, video, ended), "hls");
        } catch (hlsError) {
          clearInterval(refresh);
          if (!cancelled && !unavailable(hlsError)) setState("failed");
        }
      }
    })();

    return () => {
      cancelled = true;
      clearTimeout(retry);
      clearInterval(refresh);
      session?.close();
    };
  }, [cameraId, attempt, enabled, token]);

  const message = !enabled ? t("live.player.disabled") : {
    connecting: t("live.player.connecting"),
    "waiting-stream": t("live.player.waiting"),
    forbidden: t("live.player.forbidden"),
    failed: t("live.player.failed"),
    playing: null,
  }[state];

  return (
    <figure id={`player-${cameraId}`} className="relative aspect-video w-full overflow-hidden rounded-lg bg-foreground">
      <video ref={videoRef} className="size-full object-contain" autoPlay muted playsInline aria-label={t("live.player.label", { name: cameraName })} />
      {message && (
        <figcaption className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-4 text-center text-sm text-background" role="status">
          {message}
          {state === "failed" && enabled && (
            <Button variant="secondary" className="min-h-11" onClick={() => setAttempt((count) => count + 1)}>{t("common.retry")}</Button>
          )}
        </figcaption>
      )}
      {enabled && state === "playing" && (
        <span className="absolute top-2 right-2 rounded-md bg-background/80 px-2 py-1 font-mono text-xs">
          {transport === "hls" ? t("live.player.hls") : t("live.player.webrtc")}
        </span>
      )}
    </figure>
  );
}
