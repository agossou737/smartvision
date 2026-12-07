import { useTranslation } from "react-i18next";
import { QueryError } from "@/components/QueryError";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CameraGrants } from "./CameraGrants";
import { useUsers } from "./queries";

// Super administrators and the engine's service account see every camera (backend accessible_camera_ids); grants do not apply.
const seesAll = (role: string) => role === "SUPER_ADMIN" || role === "AI_ENGINE";

export function UsersPage() {
  const { t } = useTranslation();
  const users = useUsers();
  const rows = users.data?.items ?? [];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl font-semibold">{t("users.title")}</h1>
        {users.data && <p className="text-sm text-muted-foreground">{t("users.count", { count: rows.length })}</p>}
        <p className="max-w-prose text-sm text-muted-foreground">{t("users.intro")}</p>
      </div>
      {users.isPending && <Skeleton className="h-48 w-full" role="status" aria-label={t("common.loading")} />}
      {users.isError && <QueryError error={users.error} onRetry={() => void users.refetch()} />}
      {users.isSuccess && rows.length === 0 && <p>{t("users.empty")}</p>}
      {rows.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("users.columns.name")}</TableHead>
              <TableHead className="hidden sm:table-cell">{t("users.columns.role")}</TableHead>
              <TableHead>{t("users.columns.cameras")}</TableHead>
              <TableHead><span className="sr-only">{t("users.columns.actions")}</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id}>
                <TableCell className="whitespace-normal">
                  <span className="block">{row.display_name}</span>
                  <span className="block font-mono text-xs text-muted-foreground">{row.username}</span>
                  {!row.is_active && <Badge variant="outline">{t("users.inactive")}</Badge>}
                </TableCell>
                {/* common.roles.SUPER_ADMIN, .ADMIN, .SUPERVISOR, .OPERATOR, .AI_ENGINE */}
                <TableCell className="hidden sm:table-cell">{t(`common.roles.${row.role}`, { defaultValue: row.role })}</TableCell>
                <TableCell>{seesAll(row.role) ? t("users.all_cameras") : t("users.cameras_count", { count: row.camera_ids.length })}</TableCell>
                <TableCell className="text-right">{!seesAll(row.role) && <CameraGrants user={row} />}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
