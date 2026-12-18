import { zodResolver } from "@hookform/resolvers/zod";
import { CircleAlertIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Controller, FormProvider, useForm, useFormContext } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { toast } from "sonner";
import { ApiError } from "@/api/client";
import type { CameraDraft, CameraEditView, CameraFormValues } from "@/api/mappers";
import { sourceTypes } from "@/api/mappers";
import { useMe } from "@/api/me";
import { PageTitle } from "@/components/PageTitle";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader } from "@/components/ui/empty";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useIsMobile } from "@/hooks/use-mobile";
import { fieldAttrs, guard, sanitize } from "@/lib/inputs";
import { cn } from "@/lib/utils";
import { cameraSchema } from "./cameraSchema";
import { useCamera, useSaveCamera } from "./useCameras";

type FieldName = keyof CameraFormValues;

// Reading order of the form: the error summary lists its links in this order.
const fieldNames: FieldName[] = ["code", "name", "location", "description", "source_type", "source_url", "camera_type", "width", "height", "fps"];

// The server checks the same rules as the schema, so a field it refuses gets the field's usual message.
const serverMessages: Record<FieldName, string> = {
  code: "code_format",
  name: "name_too_long",
  location: "location_too_long",
  description: "description_too_long",
  source_type: "source_type_required",
  source_url: "url_rtsp",
  camera_type: "camera_type_too_long",
  width: "positive_integer",
  height: "positive_integer",
  fps: "fps_range",
};

const emptyCamera: CameraFormValues = {
  code: "",
  name: "",
  location: "",
  description: "",
  source_type: "",
  source_url: "",
  camera_type: "",
  width: "",
  height: "",
  fps: "",
};

/** ECR-004: creates a camera (`/cameras/new`) or edits one (`/cameras/:id/edit`), never showing its source address. */
export function CameraFormPage() {
  const { canManageCameras } = useMe();
  const params = useParams();
  const isEdit = params.id !== undefined;
  const id = isEdit && /^[1-9]\d{0,15}$/.test(params.id ?? "") ? Number(params.id) : null;
  const camera = useCamera(canManageCameras ? id : null);

  // RM-001: only camera managers may write
  if (!canManageCameras) return <ReaderNotice />;
  if (!isEdit) return <CameraForm camera={null} />;
  if (id === null || (camera.error instanceof ApiError && camera.error.status === 404)) return <CameraNotFound />;
  if (camera.isError) return <LoadError onRetry={() => void camera.refetch()} />;
  if (camera.isPending) return <FormSkeleton />;
  return <CameraForm camera={camera.data} />;
}

function CameraForm({ camera }: { camera: CameraEditView | null }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const isMobile = useIsMobile();
  const save = useSaveCamera(camera?.id ?? null);
  const [alert, setAlert] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  // bumped on a refused submit; the summary, or the server alert, takes the focus once rendered
  const [focusRequest, setFocusRequest] = useState(0);
  const handledFocusRequest = useRef(0);
  const summary = useRef<HTMLDivElement>(null);
  const serverAlert = useRef<HTMLDivElement>(null);
  const form = useForm({
    resolver: zodResolver(cameraSchema(camera?.sourceType ?? null)),
    defaultValues: camera?.values ?? emptyCamera,
    // validate a field when it is first left, then on every change (forms-ux, rule 1)
    mode: "onTouched",
    reValidateMode: "onChange",
    // the error summary takes the focus instead
    shouldFocusError: false,
  });
  const { errors, dirtyFields, isSubmitting, submitCount } = form.formState;

  useEffect(() => {
    const target = summary.current ?? serverAlert.current;
    if (focusRequest === handledFocusRequest.current || !target) return;
    handledFocusRequest.current = focusRequest;
    target.focus();
  });

  if (gone) return <CameraNotFound />;

  const showServerError = (error: Error, draft: CameraDraft) => {
    setFocusRequest((n) => n + 1);
    if (!(error instanceof ApiError) || error.status >= 500) return setAlert("server_unreachable");
    if (error.status === 404) return setGone(true);
    if (error.status === 403) return setAlert("forbidden");
    const fieldError = (name: FieldName, message: string) => form.setError(name, { message: `cameras.form.errors.${message}` });
    if (error.status === 409) fieldError("code", "code_taken");
    else if (error.status !== 422) return setAlert("save_failed");
    const known = Object.entries(error.fieldErrors).flatMap(([field, rule]) => {
      const name = fieldNames.find((f) => f === field);
      return name ? [{ name, rule }] : [];
    });
    for (const { name, rule } of known) fieldError(name, name === "source_url" && rule === "string_too_long" ? "url_too_long" : serverMessages[name]);
    // a 422 of update_camera names no field: it is about the source when the request changed it
    if (error.status === 422 && !known.length) {
      if (draft.source_url !== "") fieldError("source_url", "url_rtsp");
      else if (dirtyFields.source_type) fieldError("source_url", "url_required_on_type_change");
      else return setAlert("save_failed");
    }
  };

  const onValid = async (draft: CameraDraft) => {
    setAlert(null);
    try {
      const savedId = await save.mutateAsync({ draft, changed: dirtyFields });
      toast.success(t(camera ? "cameras.form.toast.updated" : "cameras.form.toast.created"));
      // after a creation, the raw stream shows whether the camera answers (ui.md, decision 5)
      await navigate(camera ? "/cameras" : `/cameras/${savedId}/live?stream=raw`);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      showServerError(error, draft);
    } finally {
      // RM-007: the address leaves the form state and the mutation cache once sent, whatever the answer
      form.setValue("source_url", "");
      save.reset();
    }
  };

  const onInvalid = () => setFocusRequest((n) => n + 1);
  const cancel = () => void (location.key === "default" ? navigate("/cameras") : navigate(-1));
  const invalid = fieldNames.filter((name) => errors[name]?.message);

  return (
    <FormProvider {...form}>
      <PageTitle>{camera ? t("cameras.form.edit_title", { name: camera.name }) : t("cameras.form.create_title")}</PageTitle>
      <form
        noValidate
        className="flex max-w-2xl flex-col gap-10"
        onSubmit={form.handleSubmit(onValid, onInvalid)}
      >
        {submitCount > 0 && invalid.length > 0 && (
          <Alert ref={summary} tabIndex={-1} variant="destructive" aria-labelledby="error-summary-title">
            <CircleAlertIcon aria-hidden="true" />
            <AlertTitle id="error-summary-title">{t("errors.summary_title")}</AlertTitle>
            <AlertDescription>
              <ul className="flex flex-col gap-1">
                {invalid.map((name) => (
                  <li key={name}>
                    <a
                      href={`#${name}`}
                      className="inline-flex min-h-11 items-center underline underline-offset-4 md:min-h-0"
                      onClick={(event) => {
                        event.preventDefault();
                        document.getElementById(name)?.focus();
                      }}
                    >
                      {name === "source_url" ? t(sourceUrlLabel(camera, form.getValues("source_type"))) : t(`cameras.form.fields.${name}.label`)}
                    </a>
                  </li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}

        {alert && (
          <Alert ref={serverAlert} tabIndex={-1} variant="destructive">
            <CircleAlertIcon aria-hidden="true" />
            {/* cameras.form.alerts.save_failed, cameras.form.alerts.forbidden, cameras.form.alerts.server_unreachable */}
            <AlertTitle>{t(`cameras.form.alerts.${alert}`)}</AlertTitle>
          </Alert>
        )}

        <FieldSet>
          <FieldLegend className="data-[variant=legend]:text-lg">{t("cameras.form.groups.identification")}</FieldLegend>
          <FieldGroup>
            {camera ? (
              <Field>
                <FieldTitle>{t("cameras.form.fields.code.label")}</FieldTitle>
                <p className="font-mono break-all">{camera.code}</p>
                <FieldDescription>{t("cameras.form.fields.code.read_only")}</FieldDescription>
              </Field>
            ) : (
              <TextField name="code" kind="cameraCode" required mono />
            )}
            <TextField name="name" required />
            <TextField name="location" />
            <TextField name="description" multiline />
          </FieldGroup>
        </FieldSet>

        <SourceFieldSet camera={camera} />

        <FieldSet>
          <FieldLegend className="data-[variant=legend]:text-lg">{t("cameras.form.groups.technical")}</FieldLegend>
          <FieldGroup>
            <TextField name="camera_type" />
            <div className="grid gap-6 md:grid-cols-2">
              <TextField name="width" kind="integer" />
              <TextField name="height" kind="integer" />
            </div>
            <TextField name="fps" kind="decimal" />
          </FieldGroup>
        </FieldSet>

        <div className="flex flex-col gap-2 md:flex-row md:gap-4">
          <Button type="submit" disabled={isSubmitting || save.isPending} className="min-h-11 w-full md:w-auto">
            {save.isPending ? t("cameras.form.saving") : t("cameras.form.save")}
          </Button>
          <Button type="button" variant={isMobile ? "link" : "outline"} className="min-h-11" onClick={cancel}>
            {t("cameras.form.cancel")}
          </Button>
        </div>
      </form>
    </FormProvider>
  );
}

// On edit the address is optional until the source type changes (RM-007).
const sourceUrlLabel = (camera: CameraEditView | null, sourceType: string) =>
  camera === null
    ? "cameras.form.fields.source_url.label"
    : sourceType === camera.sourceType
      ? "cameras.form.fields.source_url.label_edit"
      : "cameras.form.fields.source_url.label_edit_required";

type Kind = "cameraCode" | "integer" | "decimal";

/** One labelled input of the form, with its help, its error and, for a catalogue type, its guard and sanitiser. */
function TextField({ name, kind, required, mono, multiline }: { name: FieldName; kind?: Kind; required?: boolean; mono?: boolean; multiline?: boolean }) {
  const { t } = useTranslation();
  const { register, formState } = useFormContext<CameraFormValues>();
  const error = formState.errors[name]?.message;
  const field = register(name);
  const props = {
    id: name,
    required,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? `${name}-help ${name}-error` : `${name}-help`,
  };
  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={name}>{t(`cameras.form.fields.${name}.label`)}</FieldLabel>
      <FieldDescription id={`${name}-help`}>{t(`cameras.form.fields.${name}.help`)}</FieldDescription>
      {multiline ? (
        <Textarea {...props} {...field} rows={4} />
      ) : (
        <Input
          {...props}
          {...(kind && fieldAttrs[kind])}
          {...field}
          className={mono ? "min-h-11 font-mono" : "min-h-11"}
          onBeforeInput={kind && guard[kind]}
          onChange={(event) => {
            if (kind) event.target.value = sanitize[kind](event.target.value);
            void field.onChange(event);
          }}
        />
      )}
      {error && <FieldError id={`${name}-error`}>{t(error)}</FieldError>}
    </Field>
  );
}

/** The sensitive group: the current host as context, the new address masked by default (RM-007, ui.md decision 8). */
function SourceFieldSet({ camera }: { camera: CameraEditView | null }) {
  const { t } = useTranslation();
  const { control, register, formState, watch, trigger } = useFormContext<CameraFormValues>();
  const [revealed, setRevealed] = useState(false);
  const sourceType = watch("source_type");
  const typeError = formState.errors.source_type?.message;
  const urlError = formState.errors.source_url?.message;
  const typeChanged = camera !== null && sourceType !== camera.sourceType;
  const urlRequired = camera === null || typeChanged;
  const url = register("source_url");

  return (
    // the tint sits on a wrapper: a legend inside a padded fieldset is drawn on its top edge
    <div className="rounded-lg bg-muted p-4 md:p-6">
      <FieldSet>
        <FieldLegend className="data-[variant=legend]:text-lg">{t("cameras.form.groups.source")}</FieldLegend>
        <FieldDescription>{t("cameras.form.source_notice")}</FieldDescription>
        {camera && (
          <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
            <span className="text-muted-foreground">{t("cameras.form.current_source")}</span>
            <span>{camera.sourceLabel}</span>
            {camera.host ? (
              <code className="rounded-sm bg-background px-1.5 py-0.5 font-mono break-all">{camera.host}</code>
            ) : (
              <span className="text-muted-foreground">{t("cameras.form.address_hidden")}</span>
            )}
          </p>
        )}
        <FieldGroup>
          <Field data-invalid={typeError ? true : undefined}>
            <FieldLabel htmlFor="source_type">{t("cameras.form.fields.source_type.label")}</FieldLabel>
            <Controller
              name="source_type"
              control={control}
              render={({ field }) => (
                <Select
                  value={field.value}
                  onValueChange={(value) => {
                    field.onChange(value);
                    // the address rule depends on the type (RM-007)
                    if (formState.submitCount || formState.touchedFields.source_url) void trigger("source_url");
                  }}
                >
                  <SelectTrigger
                    id="source_type"
                    ref={field.ref}
                    aria-required="true"
                    aria-invalid={typeError ? true : undefined}
                    aria-describedby={typeError ? "source_type-error" : undefined}
                    className="min-h-11 w-full bg-background"
                  >
                    <SelectValue placeholder={t("cameras.form.fields.source_type.placeholder")} />
                  </SelectTrigger>
                  <SelectContent>
                    {sourceTypes.options.map((type) => (
                      <SelectItem key={type} value={type} className="min-h-11 md:min-h-8">
                        {/* cameras.source_types.RTSP, cameras.source_types.FILE, cameras.source_types.WEBCAM */}
                        {t(`cameras.source_types.${type}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
            {typeError && <FieldError id="source_type-error">{t(typeError)}</FieldError>}
          </Field>

          <Field data-invalid={urlError ? true : undefined}>
            <FieldLabel htmlFor="source_url">{t(sourceUrlLabel(camera, sourceType))}</FieldLabel>
            <FieldDescription id="source_url-help">
              {/* cameras.form.fields.source_url.help.RTSP, cameras.form.fields.source_url.help.FILE, cameras.form.fields.source_url.help.WEBCAM */}
              {t(`cameras.form.fields.source_url.help.${sourceType || "RTSP"}`)}
              {camera && !typeChanged && <> {t("cameras.form.fields.source_url.help_keep")}</>}
            </FieldDescription>
            <div className="flex gap-2">
              <Input
                id="source_url"
                // never a password field: browsers would offer to save the credentials it carries, or autofill another camera's
                type="text"
                required={urlRequired}
                {...fieldAttrs.sourceUrl}
                data-1p-ignore
                data-lpignore="true"
                {...url}
                className={cn("min-h-11 bg-background font-mono", !revealed && "text-security-disc")}
                aria-invalid={urlError ? true : undefined}
                aria-describedby={urlError ? "source_url-help source_url-error" : "source_url-help"}
                onBlur={(event) => {
                  event.target.value = sanitize.sourceUrl(event.target.value);
                  void url.onBlur(event);
                }}
              />
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                aria-controls="source_url"
                onClick={() => setRevealed((shown) => !shown)}
              >
                {revealed ? t("cameras.form.hide") : t("cameras.form.show")}
              </Button>
            </div>
            {urlError && <FieldError id="source_url-error">{t(urlError)}</FieldError>}
          </Field>
        </FieldGroup>
      </FieldSet>
    </div>
  );
}

function CenteredState({ title, text }: { title: string; text: string }) {
  const { t } = useTranslation();
  return (
    <Empty className="border">
      <EmptyHeader className="max-w-xl">
        <PageTitle className="text-xl font-medium">{title}</PageTitle>
        <EmptyDescription className="text-base">{text}</EmptyDescription>
      </EmptyHeader>
      <Button asChild variant="outline" className="min-h-11">
        <Link to="/cameras">{t("cameras.form.back")}</Link>
      </Button>
    </Empty>
  );
}

function ReaderNotice() {
  const { t } = useTranslation();
  return <CenteredState title={t("cameras.form.reader.title")} text={t("cameras.form.reader.text")} />;
}

// RM-002: a camera that is not granted and one that does not exist look the same
export function CameraNotFound() {
  const { t } = useTranslation();
  return <CenteredState title={t("cameras.form.not_found.title")} text={t("cameras.form.not_found.text")} />;
}

function LoadError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <>
      <PageTitle>{t("cameras.form.edit_title_loading")}</PageTitle>
      <Alert variant="destructive" className="max-w-2xl">
        <CircleAlertIcon aria-hidden="true" />
        <AlertTitle>{t("cameras.form.load_error")}</AlertTitle>
        <AlertDescription className="pt-2">
          <Button variant="outline" className="min-h-11 md:min-h-8" onClick={onRetry}>
            {t("common.retry")}
          </Button>
        </AlertDescription>
      </Alert>
    </>
  );
}

function FormSkeleton() {
  const { t } = useTranslation();
  const group = (fields: number, extra?: ReactNode) => (
    <div className="flex flex-col gap-6">
      <Skeleton className="h-6 w-48" />
      {extra}
      {Array.from({ length: fields }, (_, i) => (
        <div key={i} className="flex flex-col gap-2">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-11 w-full" />
        </div>
      ))}
    </div>
  );
  return (
    <>
      <PageTitle>{t("cameras.form.edit_title_loading")}</PageTitle>
      <div role="status" className="flex max-w-2xl flex-col gap-10">
        <span className="sr-only">{t("cameras.form.loading")}</span>
        {group(4)}
        {group(2, <Skeleton className="h-12 w-full" />)}
        {group(4)}
      </div>
    </>
  );
}
