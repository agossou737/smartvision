import { MoreHorizontal } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { toast } from "sonner";
import { ApiError } from "@/api/problems";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { isSuperAdmin } from "@/app/navigation";
import { useSession } from "@/features/auth/useSession";
import { connectionTestText } from "./CameraStatus";
import { useCameraMutations, type Camera } from "./queries";

const failure = (error: unknown) => toast.error(error instanceof ApiError ? error.title : String(error));

export function CameraActions({ camera }: { camera: Camera }) {
  const { t } = useTranslation();
  const { user } = useSession();
  const { update, remove, test } = useCameraMutations();
  const [confirmDelete, setConfirmDelete] = useState(false);

  const runTest = () => test.mutate(camera.id, { onSuccess: (result) => toast(connectionTestText(t, result)), onError: failure });
  const toggle = () =>
    update.mutate(
      { cameraId: camera.id, body: { is_enabled: !camera.is_enabled } },
      { onSuccess: () => toast.success(t(camera.is_enabled ? "cameras.toast.disabled" : "cameras.toast.enabled", { name: camera.name })), onError: failure },
    );
  const destroy = () => remove.mutate(camera.id, { onSuccess: () => toast.success(t("cameras.toast.deleted", { name: camera.name })), onError: failure });

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" className="min-h-11 min-w-11" aria-label={t("cameras.actions.menu", { name: camera.name })}>
            <MoreHorizontal aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild><Link to={`/cameras/${camera.id}`}>{t("cameras.actions.edit")}</Link></DropdownMenuItem>
          <DropdownMenuItem onSelect={runTest}>{t("cameras.actions.test")}</DropdownMenuItem>
          <DropdownMenuItem onSelect={toggle}>{t(camera.is_enabled ? "cameras.actions.disable" : "cameras.actions.enable")}</DropdownMenuItem>
          <DropdownMenuItem asChild><Link to={`/cameras/${camera.id}/zones`}>{t("cameras.actions.zones")}</Link></DropdownMenuItem>
          {isSuperAdmin(user.roles) && (
            <DropdownMenuItem variant="destructive" onSelect={() => setConfirmDelete(true)}>{t("cameras.actions.delete")}</DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("cameras.delete.title", { name: camera.name })}</AlertDialogTitle>
            <AlertDialogDescription>{t("cameras.delete.body")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction className="min-h-11" variant="destructive" onClick={destroy}>{t("cameras.actions.delete")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
