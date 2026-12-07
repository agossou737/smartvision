import { useTranslation } from "react-i18next";
import { useLiveStore, type VehicleEvent } from "@/features/live-state/useLiveStore";
import { cn } from "@/lib/utils";
import { STATE_DOT } from "./states";

const EMPTY: VehicleEvent[] = [];

// Fed by the WebSocket VEHICLE_* messages (Ruling R3: pushed by the engine from phase 10 on).
export function EventFeed({ cameraId }: { cameraId: number }) {
  const { t, i18n } = useTranslation();
  const events = useLiveStore((state) => state.vehicleEvents[cameraId] ?? EMPTY);
  const time = new Intl.DateTimeFormat(i18n.language, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  if (events.length === 0) return <p className="text-sm text-muted-foreground">{t("live.feed.empty")}</p>;
  return (
    <ol className="flex flex-col divide-y" aria-live="polite">
      {events.map((event) => (
        <li key={`${event.session_id}-${event.occurred_at}-${event.state}`} className="feed-row py-2 text-sm">
          <time className="font-mono text-muted-foreground" dateTime={event.occurred_at}>{time.format(new Date(event.occurred_at))}</time>
          <span className="inline-flex items-center gap-2">
            <span aria-hidden className={cn("size-2 shrink-0 rounded-full", STATE_DOT[event.state] ?? STATE_DOT.UNKNOWN)} />
            {/* live.states.PARKED, .DRIVING, .STOPPED, .UNKNOWN */}
            <span><span className="font-mono">#{String(event.display_number).padStart(3, "0")}</span> {t(`live.states.${event.state}`, { defaultValue: event.state })}</span>
          </span>
          {event.previous_state && (
            <span className="col-start-2 text-muted-foreground">{t("live.feed.before", { state: t(`live.states.${event.previous_state}`, { defaultValue: event.previous_state }) })}</span>
          )}
        </li>
      ))}
    </ol>
  );
}
