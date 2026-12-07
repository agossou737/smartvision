import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";
import { QueryError } from "@/components/QueryError";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useCameras } from "@/features/cameras/queries";
import { VEHICLE_STATES } from "@/features/live/states";
import { formatDuration } from "./duration";
import { useSessions, type SessionFilters } from "./queries";
import { presenceSeconds, SessionState, vehicleNumber } from "./SessionState";

const CATEGORIES = ["car", "motorcycle", "bus", "truck"] as const;
const FILTER_KEYS = ["camera_id", "category", "state", "from", "to"] as const;
const ALL = "all";

// Dates stay as YYYY-MM-DD in the URL; the API wants instants covering whole local days.
function filtersOf(params: URLSearchParams): SessionFilters {
  const from = params.get("from");
  const to = params.get("to");
  return {
    camera_id: params.get("camera_id") ? Number(params.get("camera_id")) : undefined,
    category: params.get("category") ?? undefined,
    state: (params.get("state") ?? undefined) as SessionFilters["state"],
    from: from ? new Date(`${from}T00:00:00`).toISOString() : undefined,
    to: to ? new Date(`${to}T23:59:59.999`).toISOString() : undefined,
  };
}

export function HistoryPage() {
  const { t, i18n } = useTranslation();
  const [params, setParams] = useSearchParams();
  const sessions = useSessions(filtersOf(params));
  const cameras = useCameras();
  const cameraName = (id: number) => cameras.data?.items.find((item) => item.id === id)?.name ?? t("history.camera_fallback", { id });
  const dateTime = new Intl.DateTimeFormat(i18n.language, { dateStyle: "short", timeStyle: "medium" });
  const filtered = FILTER_KEYS.some((key) => params.get(key));
  const rows = sessions.data?.pages.flatMap((page) => page.items) ?? [];

  const setFilter = (key: (typeof FILTER_KEYS)[number], value: string) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (value && value !== ALL) next.set(key, value);
      else next.delete(key);
      return next;
    }, { replace: true });

  const select = (key: "camera_id" | "category" | "state", items: { value: string; label: string }[]) => (
    <Field>
      <FieldLabel htmlFor={`filter-${key}`}>{t(`history.filters.${key}`)}</FieldLabel>
      <Select value={params.get(key) ?? ALL} onValueChange={(value) => setFilter(key, value)}>
        <SelectTrigger id={`filter-${key}`} className="min-h-11 w-full"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{t("history.filters.all")}</SelectItem>
          {items.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
        </SelectContent>
      </Select>
    </Field>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl font-semibold">{t("history.title")}</h1>
        {sessions.data && <p className="text-sm text-muted-foreground">{t("history.count", { count: rows.length })}</p>}
      </div>

      <search className="@container">
        <div className="grid gap-3 @md:grid-cols-3 @4xl:grid-cols-5">
          {select("camera_id", cameras.data?.items.map((item) => ({ value: String(item.id), label: item.name })) ?? [])}
          {/* history.categories.car, .motorcycle, .bus, .truck */}
          {select("category", CATEGORIES.map((value) => ({ value, label: t(`history.categories.${value}`) })))}
          {select("state", VEHICLE_STATES.map((value) => ({ value, label: t(`live.states_title.${value}`) })))}
          {(["from", "to"] as const).map((key) => (
            <Field key={key}>
              <FieldLabel htmlFor={`filter-${key}`}>{t(`history.filters.${key}`)}</FieldLabel>
              <Input id={`filter-${key}`} type="date" className="min-h-11" value={params.get(key) ?? ""} onChange={(event) => setFilter(key, event.target.value)} />
            </Field>
          ))}
        </div>
      </search>

      {sessions.isPending && <Skeleton className="h-64 w-full" role="status" aria-label={t("common.loading")} />}
      {sessions.isError && <QueryError error={sessions.error} onRetry={() => void sessions.refetch()} />}
      {sessions.isSuccess && rows.length === 0 && (
        <div className="flex flex-col items-start gap-2">
          <p>{t(filtered ? "history.empty_filtered" : "history.empty")}</p>
          {filtered && <Button variant="outline" className="min-h-11" onClick={() => setParams(new URLSearchParams(), { replace: true })}>{t("history.reset")}</Button>}
        </div>
      )}
      {rows.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("history.columns.vehicle")}</TableHead>
              <TableHead>{t("history.columns.category")}</TableHead>
              <TableHead className="hidden lg:table-cell">{t("history.columns.camera")}</TableHead>
              <TableHead className="hidden md:table-cell">{t("history.columns.first_seen")}</TableHead>
              <TableHead className="hidden xl:table-cell">{t("history.columns.last_seen")}</TableHead>
              <TableHead>{t("history.columns.presence")}</TableHead>
              <TableHead className="hidden sm:table-cell">{t("history.columns.state")}</TableHead>
              <TableHead className="hidden lg:table-cell">{t("history.columns.events")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id}>
                <TableCell>
                  <Link to={`/history/${row.id}`} className="inline-flex min-h-11 items-center font-mono underline-offset-4 hover:underline">{vehicleNumber(row.display_number)}</Link>
                </TableCell>
                <TableCell>{t(`history.categories.${row.category}`, { defaultValue: row.category })}</TableCell>
                <TableCell className="hidden lg:table-cell">{cameraName(row.camera_id)}</TableCell>
                <TableCell className="hidden font-mono md:table-cell">{dateTime.format(new Date(row.first_seen_at))}</TableCell>
                <TableCell className="hidden font-mono xl:table-cell">{dateTime.format(new Date(row.last_seen_at))}</TableCell>
                <TableCell className="font-mono">{formatDuration(presenceSeconds(row), t)}</TableCell>
                <TableCell className="hidden sm:table-cell"><SessionState state={row.state} /></TableCell>
                <TableCell className="hidden font-mono lg:table-cell">{row.events_count}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {sessions.hasNextPage && (
        <Button variant="outline" className="min-h-11 self-start" onClick={() => void sessions.fetchNextPage()} disabled={sessions.isFetchingNextPage}>{t("history.load_more")}</Button>
      )}
    </div>
  );
}
