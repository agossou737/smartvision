import { useTranslation } from "react-i18next";
import { QueryError } from "@/components/QueryError";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAudit, useUsers } from "./queries";

export function AuditPage() {
  const { t, i18n } = useTranslation();
  const audit = useAudit();
  const users = useUsers();
  const dateTime = new Intl.DateTimeFormat(i18n.language, { dateStyle: "short", timeStyle: "medium" });
  const rows = audit.data?.pages.flatMap((page) => page.items) ?? [];
  const actor = (id: number | null, type: string) =>
    id === null ? t("audit.actor_system", { type }) : users.data?.items.find((item) => item.id === id)?.display_name ?? t("audit.actor_fallback", { id });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl font-semibold">{t("audit.title")}</h1>
        {audit.data && <p className="text-sm text-muted-foreground">{t("audit.count", { count: rows.length })}</p>}
      </div>
      {audit.isPending && <Skeleton className="h-64 w-full" role="status" aria-label={t("common.loading")} />}
      {audit.isError && <QueryError error={audit.error} onRetry={() => void audit.refetch()} />}
      {audit.isSuccess && rows.length === 0 && <p>{t("audit.empty")}</p>}
      {rows.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("audit.columns.time")}</TableHead>
              <TableHead className="hidden sm:table-cell">{t("audit.columns.actor")}</TableHead>
              <TableHead>{t("audit.columns.action")}</TableHead>
              <TableHead className="hidden md:table-cell">{t("audit.columns.target")}</TableHead>
              <TableHead className="hidden sm:table-cell">{t("audit.columns.outcome")}</TableHead>
              <TableHead className="hidden lg:table-cell">{t("audit.columns.ip")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id}>
                <TableCell className="whitespace-normal">
                  <span className="block font-mono">{dateTime.format(new Date(row.occurred_at))}</span>
                  {/* Under 640 px the author moves under the date so the action stays on screen. */}
                  <span className="block sm:hidden">{actor(row.actor_id ?? null, row.actor_type)}</span>
                </TableCell>
                <TableCell className="hidden sm:table-cell">{actor(row.actor_id ?? null, row.actor_type)}</TableCell>
                {/* Action codes are the audit's own identifiers, shown as recorded. */}
                <TableCell className="font-mono break-all whitespace-normal">{row.action}</TableCell>
                <TableCell className="hidden font-mono md:table-cell">{row.target_type ? `${row.target_type} ${row.target_id ?? ""}` : ""}</TableCell>
                <TableCell className="hidden sm:table-cell">{t(`audit.outcomes.${row.outcome}`, { defaultValue: row.outcome })}</TableCell>
                <TableCell className="hidden font-mono lg:table-cell">{row.ip_address}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {audit.hasNextPage && (
        <Button variant="outline" className="min-h-11 self-start" onClick={() => void audit.fetchNextPage()} disabled={audit.isFetchingNextPage}>{t("audit.load_more")}</Button>
      )}
    </div>
  );
}
