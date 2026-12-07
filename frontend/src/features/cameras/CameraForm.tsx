import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useRef, useState } from "react";
import { Controller, useForm, type FieldErrors } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";
import { toast } from "sonner";
import { toastProblem } from "@/components/toastProblem";
import { ApiError } from "@/api/problems";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { QueryError } from "@/components/QueryError";
import { connectionTestText } from "./CameraStatus";
import { useCamera, useCameraMutations, type Camera } from "./queries";
import { cameraSchema, type CameraValues } from "./schema";

const FIELDS = ["code", "name", "location", "description", "source_type", "source_url"] as const;
type FieldName = (typeof FIELDS)[number];

const empty: CameraValues = { code: "", name: "", location: "", description: "", source_type: "RTSP", source_url: "" };

function valuesOf(camera: Camera): CameraValues {
  const sourceType = camera.source_type === "FILE" ? "FILE" : "RTSP";
  return { code: camera.code, name: camera.name, location: camera.location ?? "", description: camera.description ?? "", source_type: sourceType, source_url: "" };
}

export function CameraForm() {
  const { t } = useTranslation();
  const { cameraId: param } = useParams();
  const cameraId = param ? Number(param) : undefined;
  const camera = useCamera(cameraId);
  if (cameraId === undefined) return <CameraFormBody />;
  if (camera.isPending) return <Skeleton className="h-96 w-full max-w-2xl" role="status" aria-label={t("common.loading")} />;
  if (camera.isError) return <QueryError error={camera.error} onRetry={() => void camera.refetch()} />;
  return <CameraFormBody camera={camera.data} />;
}

function CameraFormBody({ camera }: { camera?: Camera }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const editing = camera !== undefined;
  const { create, update, test } = useCameraMutations();
  const [testResult, setTestResult] = useState<string | null>(null);
  const [summary, setSummary] = useState<FieldName[]>([]);
  const summaryRef = useRef<HTMLDivElement>(null);
  const form = useForm<CameraValues>({
    resolver: zodResolver(cameraSchema(editing)),
    defaultValues: camera ? valuesOf(camera) : empty,
    mode: "onBlur",
    reValidateMode: "onChange",
  });
  const sourceType = form.watch("source_type");

  useEffect(() => {
    if (summary.length) summaryRef.current?.focus();
  }, [summary]);

  const onInvalid = (errors: FieldErrors<CameraValues>) => setSummary(FIELDS.filter((field) => errors[field]));

  const onValid = async (values: CameraValues) => {
    setSummary([]);
    const details = { name: values.name, location: values.location || null, description: values.description || null };
    try {
      if (camera) {
        const body = { ...details, ...(values.source_url ? { source_type: values.source_type, source_url: values.source_url } : {}) };
        await update.mutateAsync({ cameraId: camera.id, body });
        toast.success(t("cameras.toast.saved", { name: values.name }));
      } else {
        await create.mutateAsync({ ...details, code: values.code, source_type: values.source_type, source_url: values.source_url });
        toast.success(t("cameras.toast.created", { name: values.name }));
      }
      navigate("/cameras");
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      // The source check is a model validator: its error comes back on "body".
      const rejected = FIELDS.filter((field) => error.fieldErrors[field] || (field === "source_url" && error.fieldErrors.body));
      // Server messages are English; the field gets a translated message, the detail stays in the toast.
      // cameras.server.code, .name, .source_url, errors.server_field
      for (const field of rejected) form.setError(field, { type: "server", message: t(`cameras.server.${field}`, { defaultValue: t("errors.server_field") }) });
      if (rejected.length) setSummary(rejected);
      else toastProblem(error);
    }
  };

  const runTest = () =>
    camera && test.mutate(camera.id, { onSuccess: (result) => setTestResult(connectionTestText(t, result)), onError: (error) => setTestResult(error instanceof ApiError ? error.title : t("errors.unexpected")) });

  const message = (field: FieldName) => {
    const error = form.formState.errors[field];
    return error?.message ? [{ message: error.type === "server" ? error.message : t(error.message) }] : undefined;
  };
  const invalid = (field: FieldName) => Boolean(form.formState.errors[field]);
  const describedBy = (field: FieldName, help = false) => [help && `${field}-help`, invalid(field) && `${field}-error`].filter(Boolean).join(" ") || undefined;
  const label = (field: FieldName) => t(`cameras.fields.${field}`);

  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <Link to="/cameras" className="inline-flex min-h-11 items-center self-start text-sm text-muted-foreground underline-offset-4 hover:underline">{t("cameras.back")}</Link>
      <h1 className="font-heading text-2xl font-semibold">{camera ? camera.name : t("cameras.new_title")}</h1>

      {summary.length > 0 && (
        <Alert variant="destructive" role="alert" tabIndex={-1} ref={summaryRef}>
          <AlertTitle>{t("errors.summary_title")}</AlertTitle>
          <AlertDescription>
            <ul className="list-disc pl-4">
              {summary.map((field) => <li key={field}><a href={`#${field}`} className="underline">{label(field)}</a></li>)}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      <form noValidate onSubmit={form.handleSubmit(onValid, onInvalid)}>
        <FieldGroup>
          <Field data-invalid={invalid("code")}>
            <FieldLabel htmlFor="code">{label("code")}</FieldLabel>
            <FieldDescription id="code-help">{t("cameras.help.code")}</FieldDescription>
            <Input id="code" className="min-h-11 font-mono" autoComplete="off" spellCheck={false} required disabled={editing}
              aria-invalid={invalid("code")} aria-describedby={describedBy("code", true)} {...form.register("code")} />
            <FieldError id="code-error" errors={message("code")} />
          </Field>
          <Field data-invalid={invalid("name")}>
            <FieldLabel htmlFor="name">{label("name")}</FieldLabel>
            <Input id="name" className="min-h-11" required aria-invalid={invalid("name")} aria-describedby={describedBy("name")} {...form.register("name")} />
            <FieldError id="name-error" errors={message("name")} />
          </Field>
          <Field data-invalid={invalid("location")}>
            <FieldLabel htmlFor="location">{label("location")} {t("common.optional")}</FieldLabel>
            <Input id="location" className="min-h-11" aria-invalid={invalid("location")} aria-describedby={describedBy("location")} {...form.register("location")} />
            <FieldError id="location-error" errors={message("location")} />
          </Field>
          <Field data-invalid={invalid("description")}>
            <FieldLabel htmlFor="description">{label("description")} {t("common.optional")}</FieldLabel>
            <Textarea id="description" aria-invalid={invalid("description")} aria-describedby={describedBy("description")} {...form.register("description")} />
            <FieldError id="description-error" errors={message("description")} />
          </Field>
          <Field>
            <FieldLabel htmlFor="source_type">{label("source_type")}</FieldLabel>
            <Controller control={form.control} name="source_type" render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger id="source_type" className="min-h-11 w-full" aria-label={label("source_type")}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="RTSP">{t("cameras.source.RTSP")}</SelectItem>
                  <SelectItem value="FILE">{t("cameras.source.FILE")}</SelectItem>
                </SelectContent>
              </Select>
            )} />
          </Field>
          <Field data-invalid={invalid("source_url")}>
            <FieldLabel htmlFor="source_url">{label("source_url")}</FieldLabel>
            <FieldDescription id="source_url-help">
              {t(sourceType === "FILE" ? "cameras.help.file" : "cameras.help.rtsp")}
              {editing && ` ${t("cameras.help.keep_source")}`}
            </FieldDescription>
            <Input id="source_url" className="min-h-11 font-mono" autoComplete="off" spellCheck={false} autoCapitalize="off" required={!editing}
              aria-invalid={invalid("source_url")} aria-describedby={describedBy("source_url", true)} {...form.register("source_url")} />
            <FieldError id="source_url-error" errors={message("source_url")} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" className="min-h-11" disabled={form.formState.isSubmitting}>{t(editing ? "cameras.save" : "cameras.create")}</Button>
            {editing && <Button type="button" variant="outline" className="min-h-11" onClick={runTest} disabled={test.isPending}>{t("cameras.actions.test")}</Button>}
          </div>
          {testResult && <p role="status" className="text-sm">{testResult}</p>}
        </FieldGroup>
      </form>
    </div>
  );
}
