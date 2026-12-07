import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ApiError } from "@/api/problems";
import { QueryError } from "@/components/QueryError";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useCameras } from "@/features/cameras/queries";
import { useSaveGrants, type User } from "./queries";

export function CameraGrants({ user }: { user: User }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(() => new Set(user.camera_ids));
  const cameras = useCameras();
  const save = useSaveGrants();

  const onOpenChange = (next: boolean) => {
    if (next) setSelected(new Set(user.camera_ids));
    setOpen(next);
  };
  const toggle = (id: number, checked: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  const submit = () =>
    save.mutate({ userId: user.id, cameraIds: [...selected].sort((a, b) => a - b) }, {
      onSuccess: () => {
        toast.success(t("users.grants.saved", { name: user.display_name }));
        setOpen(false);
      },
      onError: (error) => toast.error(error instanceof ApiError ? error.detail ?? error.title : t("errors.unexpected")),
    });

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetTrigger asChild>
        <Button variant="outline" className="min-h-11" aria-label={t("users.grants.open", { name: user.display_name })}>{t("users.grants.button")}</Button>
      </SheetTrigger>
      <SheetContent className="flex flex-col">
        <SheetHeader>
          <SheetTitle>{t("users.grants.title", { name: user.display_name })}</SheetTitle>
          <SheetDescription>{t("users.grants.description")}</SheetDescription>
        </SheetHeader>
        <div className="flex-1 overflow-y-auto px-4">
          {cameras.isPending && <Skeleton className="h-24 w-full" role="status" aria-label={t("common.loading")} />}
          {cameras.isError && <QueryError error={cameras.error} onRetry={() => void cameras.refetch()} />}
          {cameras.data?.items.length === 0 && <p className="text-sm text-muted-foreground">{t("users.grants.no_camera")}</p>}
          <ul className="flex flex-col">
            {cameras.data?.items.map((item) => (
              <li key={item.id}>
                <Label htmlFor={`grant-${item.id}`} className="min-h-11 font-normal">
                  <Checkbox id={`grant-${item.id}`} checked={selected.has(item.id)} onCheckedChange={(checked) => toggle(item.id, checked === true)} />
                  {item.name}
                </Label>
              </li>
            ))}
          </ul>
        </div>
        <SheetFooter>
          <Button className="min-h-11" onClick={submit} disabled={save.isPending}>{t("users.grants.save")}</Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
