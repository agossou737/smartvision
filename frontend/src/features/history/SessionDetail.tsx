import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";
import { QueryError } from "@/components/QueryError";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDuration } from "./duration";
import { useSessionEvents, useVehicleSession } from "./queries";
import { presenceSeconds, SessionState, vehicleNumber } from "./SessionState";

export function SessionDetail() {
  const { t, i18n } = useTranslation();
  const { sessionId = "" } = useParams();
  const session = useVehicleSession(sessionId);
  const events = useSessionEvents(sessionId);
  const dateTime = new Intl.DateTimeFormat(i18n.language, { dateStyle: "short", timeStyle: "medium" });
  // Events arrive newest first; the timeline reads in the order things happened.
  const timeline = [...(events.data?.items ?? [])].sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <Link to="/history" className="inline-flex min-h-11 items-center self-start text-sm text-muted-foreground underline-offset-4 hover:underline">{t("history.back")}</Link>
      {session.isPending && <Skeleton className="h-32 w-full" role="status" aria-label={t("common.loading")} />}
      {session.isError && <QueryError error={session.error} onRetry={() => void session.refetch()} />}
      {session.data && (
        <>
          <h1 className="font-heading text-2xl font-semibold">
            {t("history.detail_title", { number: vehicleNumber(session.data.display_number), category: t(`history.categories.${session.data.category}`, { defaultValue: session.data.category }) })}
          </h1>
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            <div><dt className="text-muted-foreground">{t("history.columns.state")}</dt><dd><SessionState state={session.data.state} /></dd></div>
            <div><dt className="text-muted-foreground">{t("history.columns.presence")}</dt><dd className="font-mono">{formatDuration(presenceSeconds(session.data), t)}</dd></div>
            <div><dt className="text-muted-foreground">{t("history.columns.first_seen")}</dt><dd className="font-mono">{dateTime.format(new Date(session.data.first_seen_at))}</dd></div>
            <div><dt className="text-muted-foreground">{t("history.columns.last_seen")}</dt><dd className="font-mono">{dateTime.format(new Date(session.data.last_seen_at))}</dd></div>
          </dl>
        </>
      )}
      <section aria-labelledby="timeline-title" className="flex flex-col gap-2">
        <h2 id="timeline-title" className="font-heading text-lg font-semibold">{t("history.timeline")}</h2>
        {events.isPending && <Skeleton className="h-24 w-full" role="status" aria-label={t("common.loading")} />}
        {events.isError && <QueryError error={events.error} onRetry={() => void events.refetch()} />}
        {events.isSuccess && timeline.length === 0 && <p className="text-sm text-muted-foreground">{t("history.no_events")}</p>}
        {timeline.length > 0 && (
          <ol className="flex flex-col divide-y border-l pl-4">
            {timeline.map((event) => (
              <li key={event.id} className="feed-row py-2 text-sm">
                <time className="font-mono text-muted-foreground" dateTime={event.occurred_at}>{dateTime.format(new Date(event.occurred_at))}</time>
                {/* history.events.PARKING_OCCUPIED, .PARKING_FREED, .PARKED_OUTSIDE_SPACE, .RESTRICTED_ZONE_VIOLATION */}
                <span>{t(`history.events.${event.event_type}`, { defaultValue: event.event_type })}</span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
