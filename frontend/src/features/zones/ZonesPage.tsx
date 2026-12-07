import { Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";
import { toast } from "sonner";
import { toastProblem } from "@/components/toastProblem";
import { z } from "zod";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { QueryError } from "@/components/QueryError";
import { useCamera, useSnapshot } from "@/features/cameras/queries";
import { canSave, isClosingClick, toNormalized, type Point, type Size } from "./geometry";
import { PolygonCanvas, type Shape } from "./PolygonCanvas";
import { useLayoutMutations, useSpaces, useZones, ZONE_TYPES, type Space, type Zone, type ZoneType } from "./queries";

const ZONE_CLASS: Record<ZoneType, string> = {
  PARKING: "fill-primary/10 stroke-primary",
  TRAFFIC: "fill-state-driving/10 stroke-state-driving",
  ENTRY: "fill-state-parked/10 stroke-state-parked",
  EXIT: "fill-state-stopped/10 stroke-state-stopped",
  RESTRICTED: "fill-destructive/10 stroke-destructive",
  LOADING: "fill-state-unknown/10 stroke-state-unknown",
};
const SPACE_CLASS: Record<string, string> = {
  FREE: "fill-space-free/35 stroke-space-free",
  OCCUPIED: "fill-none stroke-space-occupied",
  UNAVAILABLE: "fill-none stroke-space-unavailable",
};
const NO_ZONE = "none";

type Draft = { kind: "zone" | "space"; id?: number; name: string; zoneType: ZoneType; zoneId: number | null; points: Point[]; closed: boolean };

const draftSchema = z.object({
  name: z.string().trim().min(1, { message: "errors.required" }).max(120, { message: "errors.too_long" }),
  // F4: a zone or a space is a polygon of 3 points or more, at most 200 (backend Polygon).
  points: z.array(z.tuple([z.number(), z.number()])).min(3, { message: "zones.errors.points" }).max(200, { message: "zones.errors.too_many_points" }),
});

const failure = toastProblem;

export function ZonesPage() {
  const { t } = useTranslation();
  const cameraId = Number(useParams().cameraId);
  const camera = useCamera(cameraId);
  const zones = useZones(cameraId);
  const spaces = useSpaces(cameraId);

  if (camera.isError) return <QueryError error={camera.error} onRetry={() => void camera.refetch()} />;
  return (
    <div className="flex flex-col gap-4">
      <Link to="/cameras" className="inline-flex min-h-11 items-center self-start text-sm text-muted-foreground underline-offset-4 hover:underline">{t("cameras.back")}</Link>
      <h1 className="font-heading text-2xl font-semibold">{t("zones.title", { name: camera.data?.name ?? "" })}</h1>
      {zones.isError && <QueryError error={zones.error} onRetry={() => void zones.refetch()} />}
      {spaces.isError && <QueryError error={spaces.error} onRetry={() => void spaces.refetch()} />}
      {zones.isPending || spaces.isPending || camera.isPending
        ? <Skeleton className="aspect-video w-full" role="status" aria-label={t("common.loading")} />
        : zones.data && spaces.data && <Editor cameraId={cameraId} zones={zones.data} spaces={spaces.data} />}
    </div>
  );
}

function Editor({ cameraId, zones, spaces }: { cameraId: number; zones: Zone[]; spaces: Space[] }) {
  const { t } = useTranslation();
  const snapshot = useSnapshot(cameraId);
  const mutations = useLayoutMutations(cameraId);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [errors, setErrors] = useState<{ name?: string; points?: string }>({});
  const drawing = draft !== null && draft.id === undefined && !draft.closed;

  const start = (kind: Draft["kind"]) => {
    setErrors({});
    setDraft({ kind, name: "", zoneType: "PARKING", zoneId: null, points: [], closed: false });
  };
  const edit = (kind: Draft["kind"], item: Zone | Space) => {
    setErrors({});
    const name = "name" in item ? item.name : item.label;
    setDraft({ kind, id: item.id, name, zoneType: "PARKING", zoneId: null, points: item.polygon as Point[], closed: true });
  };

  const onCanvasClick = (click: Point, box: Size) => {
    if (!drawing) return;
    if (isClosingClick(draft.points, click, box)) setDraft({ ...draft, closed: true });
    else setDraft({ ...draft, points: [...draft.points, toNormalized(click, box)] });
  };

  const savedName = (kind: Draft["kind"], name: string) => t(kind === "zone" ? "zones.toast.zone_saved" : "zones.toast.space_saved", { name });

  const save = async () => {
    if (!draft) return;
    const parsed = draftSchema.safeParse({ name: draft.name, points: draft.points });
    if (!parsed.success) {
      const found: typeof errors = {};
      for (const issue of parsed.error.issues) found[issue.path[0] as "name" | "points"] ??= issue.message;
      setErrors(found);
      return;
    }
    setErrors({});
    const polygon = draft.points;
    try {
      if (draft.id !== undefined) {
        if (draft.kind === "zone") await mutations.updateZone.mutateAsync({ id: draft.id, body: { polygon } });
        else await mutations.updateSpace.mutateAsync({ id: draft.id, body: { polygon } });
      } else if (draft.kind === "zone") {
        await mutations.createZone.mutateAsync({ name: draft.name.trim(), zone_type: draft.zoneType, polygon, is_active: true });
      } else {
        await mutations.createSpace.mutateAsync({ label: draft.name.trim(), zone_id: draft.zoneId, polygon });
      }
      toast.success(savedName(draft.kind, draft.name.trim()));
      setDraft(null);
    } catch (error) {
      failure(error);
    }
  };

  const shapes: Shape[] = [
    ...zones.filter((zone) => !(draft?.kind === "zone" && draft.id === zone.id))
      .map((zone) => ({ key: `zone-${zone.id}`, points: zone.polygon as Point[], className: ZONE_CLASS[zone.zone_type as ZoneType] ?? ZONE_CLASS.PARKING })),
    ...spaces.filter((space) => !(draft?.kind === "space" && draft.id === space.id))
      .map((space) => ({ key: `space-${space.id}`, points: space.polygon as Point[], className: SPACE_CLASS[space.status] ?? SPACE_CLASS.FREE, dashed: space.status === "UNAVAILABLE" })),
  ];

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="flex flex-col gap-2 lg:sticky lg:top-6 lg:col-span-2 lg:self-start">
        {/* object-fill: points are normalised to this box, so the image must fill it exactly, never be cropped. */}
        <div className="relative aspect-video w-full overflow-hidden rounded-lg border bg-muted">
          {snapshot.url
            ? <img src={snapshot.url} alt="" className="size-full object-fill" />
            : <p className="p-4 text-sm text-muted-foreground">{t(snapshot.state === "loading" ? "common.loading" : "zones.no_image")}</p>}
          <PolygonCanvas
            label={t("zones.canvas")}
            shapes={shapes}
            draft={draft}
            pointLabel={(index, total) => t("zones.point", { index: index + 1, total, name: draft?.name || t(draft?.kind === "space" ? "zones.new_space" : "zones.new_zone") })}
            onClick={drawing ? onCanvasClick : undefined}
            onChange={draft ? (points) => setDraft({ ...draft, points }) : undefined}
          />
        </div>
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {draft ? t(drawing ? "zones.help.drawing" : "zones.help.editing") : t("zones.help.idle")}
        </p>
      </div>

      <aside className="flex flex-col gap-6">
        {draft ? (
          <DraftPanel draft={draft} zones={zones} errors={errors} onChange={setDraft} onSave={save} onCancel={() => setDraft(null)} />
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button className="min-h-11" onClick={() => start("zone")}>{t("zones.add_zone")}</Button>
            <Button variant="outline" className="min-h-11" onClick={() => start("space")}>{t("zones.add_space")}</Button>
          </div>
        )}
        <ZoneList zones={zones} disabled={draft !== null} onEdit={(zone) => edit("zone", zone)} mutations={mutations} />
        <SpaceList spaces={spaces} zones={zones} disabled={draft !== null} onEdit={(space) => edit("space", space)} mutations={mutations} />
      </aside>
    </div>
  );
}

type Mutations = ReturnType<typeof useLayoutMutations>;

function DraftPanel({ draft, zones, errors, onChange, onSave, onCancel }: {
  draft: Draft; zones: Zone[]; errors: { name?: string; points?: string }; onChange(draft: Draft): void; onSave(): void; onCancel(): void;
}) {
  const { t } = useTranslation();
  const isZone = draft.kind === "zone";
  if (draft.id !== undefined) {
    return (
      <div className="flex flex-col gap-2">
        <h2 className="font-heading text-lg font-semibold">{draft.name}</h2>
        {errors.points && <p role="alert" className="text-sm text-destructive">{t(errors.points)}</p>}
        <div className="flex flex-wrap gap-2">
          <Button className="min-h-11" onClick={onSave}>{t("zones.save_shape")}</Button>
          <Button variant="outline" className="min-h-11" onClick={onCancel}>{t("common.cancel")}</Button>
        </div>
      </div>
    );
  }
  return (
    <FieldGroup>
      <h2 className="font-heading text-lg font-semibold">{t(isZone ? "zones.new_zone" : "zones.new_space")}</h2>
      <Field data-invalid={Boolean(errors.name)}>
        <FieldLabel htmlFor="draft-name">{t(isZone ? "zones.fields.zone_name" : "zones.fields.space_label")}</FieldLabel>
        <Input id="draft-name" className="min-h-11" required value={draft.name} aria-invalid={Boolean(errors.name)}
          aria-describedby={errors.name ? "draft-name-error" : undefined} onChange={(event) => onChange({ ...draft, name: event.target.value })} />
        <FieldError id="draft-name-error" errors={errors.name ? [{ message: t(errors.name) }] : undefined} />
      </Field>
      {isZone ? (
        <Field>
          <FieldLabel htmlFor="draft-type">{t("zones.fields.zone_type")}</FieldLabel>
          <Select value={draft.zoneType} onValueChange={(value) => onChange({ ...draft, zoneType: value as ZoneType })}>
            <SelectTrigger id="draft-type" className="min-h-11 w-full"><SelectValue /></SelectTrigger>
            <SelectContent>{ZONE_TYPES.map((type) => <SelectItem key={type} value={type}>{t(`zones.types.${type}`)}</SelectItem>)}</SelectContent>
          </Select>
        </Field>
      ) : (
        <Field>
          <FieldLabel htmlFor="draft-zone">{t("zones.fields.parent_zone")} {t("common.optional")}</FieldLabel>
          <ZoneSelect id="draft-zone" zones={zones} value={draft.zoneId} onChange={(zoneId) => onChange({ ...draft, zoneId })} />
        </Field>
      )}
      <Field data-invalid={Boolean(errors.points)}>
        <p className="text-sm text-muted-foreground">{t("zones.points_count", { count: draft.points.length })}</p>
        <FieldError errors={errors.points ? [{ message: t(errors.points) }] : undefined} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button className="min-h-11" onClick={onSave}>{t(isZone ? "zones.save_zone" : "zones.save_space")}</Button>
        {!draft.closed && <Button variant="outline" className="min-h-11" disabled={!canSave(draft.points)} onClick={() => onChange({ ...draft, closed: true })}>{t("zones.close_shape")}</Button>}
        <Button variant="ghost" className="min-h-11" onClick={onCancel}>{t("common.cancel")}</Button>
      </div>
    </FieldGroup>
  );
}

function ZoneSelect({ id, zones, value, onChange, label }: { id?: string; zones: Zone[]; value: number | null; onChange(zoneId: number | null): void; label?: string }) {
  const { t } = useTranslation();
  return (
    <Select value={value === null ? NO_ZONE : String(value)} onValueChange={(next) => onChange(next === NO_ZONE ? null : Number(next))}>
      <SelectTrigger id={id} aria-label={label} className="min-h-11 w-full min-w-0 flex-1"><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value={NO_ZONE}>{t("zones.no_zone")}</SelectItem>
        {zones.map((zone) => <SelectItem key={zone.id} value={String(zone.id)}>{zone.name}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

function DeleteButton({ name, onConfirm }: { name: string; onConfirm(): void }) {
  const { t } = useTranslation();
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="ghost" className="min-h-11 min-w-11" aria-label={t("zones.delete_label", { name })}><Trash2 aria-hidden /></Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("zones.delete_title", { name })}</AlertDialogTitle>
          <AlertDialogDescription>{t("zones.delete_body")}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-11">{t("common.cancel")}</AlertDialogCancel>
          <AlertDialogAction className="min-h-11" variant="destructive" onClick={onConfirm}>{t("zones.delete")}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function ZoneList({ zones, disabled, onEdit, mutations }: { zones: Zone[]; disabled: boolean; onEdit(zone: Zone): void; mutations: Mutations }) {
  const { t } = useTranslation();
  const deleted = (zone: Zone) => mutations.deleteZone.mutate(zone.id, { onSuccess: () => toast.success(t("zones.toast.deleted", { name: zone.name })), onError: failure });
  return (
    <section className="flex flex-col gap-2">
      <h2 className="font-heading text-lg font-semibold">{t("zones.zones")} <span className="font-mono text-sm font-normal text-muted-foreground">{zones.length}</span></h2>
      {zones.length === 0 && <p className="text-sm text-muted-foreground">{t("zones.empty_zones")}</p>}
      <ul aria-label={t("zones.zones")} className="flex flex-col gap-2">
        {zones.map((zone) => (
          <li key={zone.id} className="flex flex-wrap items-center gap-2 border-b pb-2">
            <span className="min-w-0 flex-1 basis-full truncate font-medium">{zone.name}</span>
            <Select value={zone.zone_type} disabled={disabled}
              onValueChange={(value) => mutations.updateZone.mutate({ id: zone.id, body: { zone_type: value as ZoneType } }, { onSuccess: () => toast.success(t("zones.toast.zone_saved", { name: zone.name })), onError: failure })}>
              <SelectTrigger aria-label={t("zones.type_of", { name: zone.name })} className="min-h-11 min-w-0 flex-1"><SelectValue /></SelectTrigger>
              <SelectContent>{ZONE_TYPES.map((type) => <SelectItem key={type} value={type}>{t(`zones.types.${type}`)}</SelectItem>)}</SelectContent>
            </Select>
            <Button variant="ghost" className="min-h-11 min-w-11" disabled={disabled} aria-label={t("zones.edit_shape_of", { name: zone.name })} onClick={() => onEdit(zone)}><Pencil aria-hidden /></Button>
            <DeleteButton name={zone.name} onConfirm={() => deleted(zone)} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function SpaceList({ spaces, zones, disabled, onEdit, mutations }: { spaces: Space[]; zones: Zone[]; disabled: boolean; onEdit(space: Space): void; mutations: Mutations }) {
  const { t } = useTranslation();
  const saved = (space: Space) => ({ onSuccess: () => toast.success(t("zones.toast.space_saved", { name: space.label })), onError: failure });
  return (
    <section className="flex flex-col gap-2">
      <h2 className="font-heading text-lg font-semibold">{t("zones.spaces")} <span className="font-mono text-sm font-normal text-muted-foreground">{spaces.length}</span></h2>
      {spaces.length === 0 && <p className="text-sm text-muted-foreground">{t("zones.empty_spaces")}</p>}
      <ul aria-label={t("zones.spaces")} className="flex flex-col gap-2">
        {spaces.map((space) => (
          <li key={space.id} className="flex flex-wrap items-center gap-2 border-b pb-2">
            <span className="min-w-0 flex-1 truncate font-mono font-medium">{space.label}</span>
            <label className="flex min-h-11 items-center gap-2 text-sm" title={t("zones.unavailable")}>
              <Switch checked={space.status === "UNAVAILABLE"} disabled={disabled} aria-label={t("zones.unavailable_of", { name: space.label })}
                onCheckedChange={(checked) => mutations.updateSpace.mutate({ id: space.id, body: { status: checked ? "UNAVAILABLE" : "FREE" } }, saved(space))} />
              {t("zones.unavailable")}
            </label>
            <Button variant="ghost" className="min-h-11 min-w-11" disabled={disabled} aria-label={t("zones.edit_shape_of", { name: space.label })} onClick={() => onEdit(space)}><Pencil aria-hidden /></Button>
            <DeleteButton name={space.label} onConfirm={() => mutations.deleteSpace.mutate(space.id, { onSuccess: () => toast.success(t("zones.toast.deleted", { name: space.label })), onError: failure })} />
            <div className="basis-full">
              <ZoneSelect zones={zones} value={space.zone_id ?? null} label={t("zones.zone_of", { name: space.label })}
                onChange={(zoneId) => mutations.updateSpace.mutate({ id: space.id, body: { zone_id: zoneId } }, saved(space))} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
