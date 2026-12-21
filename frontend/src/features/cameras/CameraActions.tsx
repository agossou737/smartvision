import { EllipsisVerticalIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { CameraRow } from "@/api/mappers";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useSetCameraEnabled } from "./useCameras";

/** Row actions for camera managers (RM-001): live view, edit, disable after confirmation or re-enable. */
export function CameraActions({ camera }: { camera: CameraRow }) {
  const { t } = useTranslation();
  const [confirming, setConfirming] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const setEnabled = useSetCameraEnabled();

  return (
    <>
      {/* non-modal, as in the shell: a modal menu aria-hides the page while its links stay focusable */}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button ref={trigger} variant="ghost" size="icon" className="size-11 md:size-8">
            <EllipsisVerticalIcon aria-hidden="true" />
            <span className="sr-only">{t("cameras.actions.trigger", { name: camera.name })}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-48">
          <DropdownMenuItem asChild className="min-h-11 md:min-h-8">
            <Link to={`/cameras/${camera.id}/live`}>{t("cameras.actions.live")}</Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild className="min-h-11 md:min-h-8">
            <Link to={`/cameras/${camera.id}/edit`}>{t("cameras.actions.edit")}</Link>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {camera.isEnabled ? (
            <DropdownMenuItem className="min-h-11 md:min-h-8" onSelect={() => setConfirming(true)}>
              {t("cameras.actions.disable")}
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem
              className="min-h-11 md:min-h-8"
              disabled={setEnabled.isPending}
              onSelect={() => setEnabled.mutate({ id: camera.id, enable: true })}
            >
              {t("cameras.actions.enable")}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            // the dialog has no trigger of its own: give the focus back to the row's menu (ECR-003)
            event.preventDefault();
            trigger.current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{t("cameras.disable_dialog.title", { name: camera.name })}</AlertDialogTitle>
            <AlertDialogDescription>{t("cameras.disable_dialog.text")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11 md:min-h-8">{t("cameras.disable_dialog.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              className="min-h-11 md:min-h-8"
              onClick={() => setEnabled.mutate({ id: camera.id, enable: false })}
            >
              {t("cameras.disable_dialog.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
