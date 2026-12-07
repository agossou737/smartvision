import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useRef, useState } from "react";
import { Controller, useForm, type FieldErrors, type Resolver } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router";
import { toast } from "sonner";
import { toastProblem } from "@/components/toastProblem";
import { ApiError } from "@/api/problems";
import { isSuperAdmin, canWrite } from "@/app/navigation";
import { QueryError } from "@/components/QueryError";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useCameras } from "@/features/cameras/queries";
import { useSession } from "@/features/auth/useSession";
import { useAiConfiguration, useAiHistory, useSaveAiConfiguration } from "./queries";
import { aiSchema, CLASSES, MODELS, NUMBER_FIELDS, toBody, toForm, type AiConfigurationWrite, type AiFormInput } from "./schema";

const GROUPS = ["detection", "behavior", "display"] as const;
const FIELD_NAMES = ["model_name", "classes", ...NUMBER_FIELDS.map((field) => field.name), "show_confidence"];
const dateFormat = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short" });

export function AiSettingsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { roles } = useSession().user;
  const { cameraId: param } = useParams();
  const cameraId = param ? Number(param) : undefined;
  const config = useAiConfiguration(cameraId);
  const cameras = useCameras();
  const cameraName = cameras.data?.items.find((item) => item.id === cameraId)?.name;
  const editable = cameraId === undefined ? isSuperAdmin(roles) : canWrite(roles);

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl font-semibold">{cameraName ? t("aiSettings.title_camera", { name: cameraName }) : t("aiSettings.title")}</h1>
        <p className="text-sm text-muted-foreground">{t(cameraId === undefined ? "aiSettings.intro.global" : "aiSettings.intro.camera")}</p>
      </div>
      <Field className="max-w-sm">
        <FieldLabel htmlFor="scope">{t("aiSettings.scope")}</FieldLabel>
        <Select value={cameraId === undefined ? "global" : String(cameraId)} onValueChange={(value) => navigate(value === "global" ? "/settings/ai" : `/cameras/${value}/ai`)}>
          <SelectTrigger id="scope" className="min-h-11 w-full"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="global">{t("aiSettings.scope_global")}</SelectItem>
            {cameras.data?.items.map((item) => <SelectItem key={item.id} value={String(item.id)}>{item.name}</SelectItem>)}
            {cameraId !== undefined && !cameraName && <SelectItem value={String(cameraId)}>{t("aiSettings.scope_camera", { id: cameraId })}</SelectItem>}
          </SelectContent>
        </Select>
      </Field>
      {!editable && <p role="note" className="text-sm">{t(cameraId === undefined ? "aiSettings.readonly.global" : "aiSettings.readonly.camera")}</p>}
      {config.isPending && <Skeleton className="h-96 w-full" role="status" aria-label={t("common.loading")} />}
      {config.isError && <QueryError error={config.error} onRetry={() => void config.refetch()} />}
      {config.data && (
        <>
          <p className="text-sm">
            {config.data.version == null ? t("aiSettings.current_default") : t("aiSettings.current", { version: config.data.version, source: t(`aiSettings.source.${config.data.source}`) })}
          </p>
          {/* Remounting on a new version resets the form to what the server stored. */}
          <AiForm key={`${cameraId ?? "global"}-${config.data.version}`} cameraId={cameraId} initial={config.data} editable={editable} />
        </>
      )}
      {cameraId !== undefined && <History cameraId={cameraId} />}
    </div>
  );
}

function AiForm({ cameraId, initial, editable }: { cameraId?: number; initial: AiConfigurationWrite; editable: boolean }) {
  const { t } = useTranslation();
  const save = useSaveAiConfiguration(cameraId);
  const [summary, setSummary] = useState<string[]>([]);
  const summaryRef = useRef<HTMLDivElement>(null);
  const form = useForm<AiFormInput>({
    resolver: zodResolver(aiSchema) as unknown as Resolver<AiFormInput>,
    defaultValues: toForm(initial),
    mode: "onBlur",
    reValidateMode: "onChange",
  });
  const errors = form.formState.errors as Record<string, { message?: string; type?: string } | undefined>;

  useEffect(() => {
    if (summary.length) summaryRef.current?.focus();
  }, [summary]);

  const onInvalid = (invalid: FieldErrors<AiFormInput>) => setSummary(FIELD_NAMES.filter((name) => invalid[name]));

  const onValid = async (values: AiFormInput) => {
    setSummary([]);
    try {
      const saved = await save.mutateAsync(toBody(values));
      toast.success(t("aiSettings.saved", { version: saved.version }));
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      // Server fields are paths such as body.behavior.still_speed; the form knows the last segment.
      const rejected = Object.keys(error.fieldErrors).map((path) => path.split(".").pop()!).filter((name) => FIELD_NAMES.includes(name));
      for (const name of rejected) form.setError(name, { type: "server", message: "errors.server_field" });
      if (rejected.length) setSummary(rejected);
      else toastProblem(error);
    }
  };

  const invalid = (name: string) => Boolean(errors[name]);
  const message = (name: string) => (errors[name]?.message ? [{ message: t(errors[name]!.message!) }] : undefined);
  const label = (name: string) => t(`aiSettings.fields.${name}.label`);
  const describedBy = (name: string) => [`${name}-help`, invalid(name) && `${name}-error`].filter(Boolean).join(" ");

  return (
    <form noValidate onSubmit={form.handleSubmit(onValid, onInvalid)} className="flex flex-col gap-4">
      {summary.length > 3 && (
        <Alert variant="destructive" role="alert" tabIndex={-1} ref={summaryRef}>
          <AlertTitle>{t("errors.summary_title")}</AlertTitle>
          <AlertDescription>
            <ul className="list-disc pl-4">
              {summary.map((name) => <li key={name}><a href={`#${name}`} className="underline">{label(name)}</a></li>)}
            </ul>
          </AlertDescription>
        </Alert>
      )}
      <fieldset disabled={!editable} className="flex min-w-0 flex-col gap-6">
        <Field className="max-w-sm">
          <FieldLabel htmlFor="model_name">{label("model_name")}</FieldLabel>
          <FieldDescription id="model_name-help">{t("aiSettings.fields.model_name.help")}</FieldDescription>
          <Controller control={form.control} name="model_name" render={({ field }) => (
            <Select value={field.value} onValueChange={field.onChange} disabled={!editable}>
              <SelectTrigger id="model_name" className="min-h-11 w-full" aria-describedby="model_name-help"><SelectValue /></SelectTrigger>
              <SelectContent>
                {MODELS.map((model) => <SelectItem key={model} value={model}>{t(`aiSettings.models.${model}`)}</SelectItem>)}
              </SelectContent>
            </Select>
          )} />
        </Field>
        {GROUPS.map((group) => (
          <FieldSet key={group} className="@container">
            <FieldLegend>{t(`aiSettings.groups.${group}`)}</FieldLegend>
            <FieldGroup className="grid gap-4 @lg:grid-cols-2">
              {group === "detection" && (
                <Field data-invalid={invalid("classes")} className="@lg:col-span-2">
                  <FieldLabel id="classes-label">{label("classes")}</FieldLabel>
                  <Controller control={form.control} name="classes" render={({ field }) => (
                    <div role="group" aria-labelledby="classes-label" aria-describedby={invalid("classes") ? "classes-error" : undefined} className="flex flex-wrap gap-x-4">
                      {CLASSES.map((name) => (
                        <Label key={name} htmlFor={`class-${name}`} className="min-h-11 font-normal">
                          <Checkbox id={`class-${name}`} checked={field.value.includes(name)} disabled={!editable}
                            onCheckedChange={(checked) => field.onChange(checked ? [...field.value, name] : field.value.filter((item) => item !== name))} />
                          {t(`aiSettings.classes.${name}`)}
                        </Label>
                      ))}
                    </div>
                  )} />
                  <FieldError id="classes-error" errors={message("classes")} />
                </Field>
              )}
              {NUMBER_FIELDS.filter((field) => field.group === group).map(({ name, integer }) => (
                <Field key={name} data-invalid={invalid(name)}>
                  <FieldLabel htmlFor={name}>{label(name)}</FieldLabel>
                  <FieldDescription id={`${name}-help`}>{t(`aiSettings.fields.${name}.help`)}</FieldDescription>
                  <Input id={name} className="min-h-11 font-mono" inputMode={integer ? "numeric" : "decimal"} autoComplete="off"
                    aria-invalid={invalid(name)} aria-describedby={describedBy(name)} {...form.register(name)} />
                  <FieldError id={`${name}-error`} errors={message(name)} />
                </Field>
              ))}
              {group === "display" && (
                <Field orientation="horizontal">
                  <FieldLabel htmlFor="show_confidence" className="min-h-11">{label("show_confidence")}</FieldLabel>
                  {/* Radix's hidden input anchors to its parent's start; this wrapper keeps it beside the switch on small screens. */}
                  <span className="relative inline-flex">
                    <Controller control={form.control} name="show_confidence" render={({ field }) => (
                      <Switch id="show_confidence" checked={field.value} onCheckedChange={field.onChange} disabled={!editable} />
                    )} />
                  </span>
                </Field>
              )}
            </FieldGroup>
          </FieldSet>
        ))}
      </fieldset>
      {editable && (
        <Button type="submit" className="min-h-11 self-start" disabled={save.isPending}>{t("aiSettings.save")}</Button>
      )}
    </form>
  );
}

function History({ cameraId }: { cameraId: number }) {
  const { t } = useTranslation();
  const history = useAiHistory(cameraId);
  return (
    <section aria-labelledby="history-title" className="flex flex-col gap-2">
      <h2 id="history-title" className="font-heading text-lg font-semibold">{t("aiSettings.history.title")}</h2>
      {history.isPending && <Skeleton className="h-24 w-full" role="status" aria-label={t("common.loading")} />}
      {history.isError && <QueryError error={history.error} onRetry={() => void history.refetch()} />}
      {history.data?.length === 0 && <p className="text-sm text-muted-foreground">{t("aiSettings.history.empty")}</p>}
      {history.data && history.data.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("aiSettings.history.version")}</TableHead>
              <TableHead>{t("aiSettings.history.date")}</TableHead>
              <TableHead className="hidden sm:table-cell">{t("aiSettings.history.model")}</TableHead>
              <TableHead>{t("aiSettings.history.confidence")}</TableHead>
              <TableHead className="hidden sm:table-cell">{t("aiSettings.history.image_size")}</TableHead>
              <TableHead className="hidden sm:table-cell">{t("aiSettings.history.fps")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {history.data.map((row) => (
              <TableRow key={row.id}>
                <TableCell className="font-mono">{row.version}{row.is_current && ` ${t("aiSettings.history.current")}`}</TableCell>
                <TableCell>{dateFormat.format(new Date(row.created_at))}</TableCell>
                <TableCell className="hidden font-mono sm:table-cell">{row.model_name}</TableCell>
                <TableCell className="font-mono">{row.detection?.confidence}</TableCell>
                <TableCell className="hidden font-mono sm:table-cell">{row.detection?.image_size}</TableCell>
                <TableCell className="hidden font-mono sm:table-cell">{row.detection?.analysis_fps}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
}
