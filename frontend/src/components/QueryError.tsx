import { useTranslation } from "react-i18next";
import { ApiError } from "@/api/problems";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

// The error state of one block, with its retry (ui.md section 3).
export function QueryError({ error, onRetry }: { error: unknown; onRetry(): void }) {
  const { t } = useTranslation();
  return (
    <Alert variant="destructive">
      <AlertTitle>{error instanceof ApiError ? error.title : t("errors.unexpected")}</AlertTitle>
      <AlertDescription>
        {error instanceof ApiError && error.detail && <p>{error.detail}</p>}
        <Button variant="outline" className="mt-2 min-h-11" onClick={onRetry}>{t("common.retry")}</Button>
      </AlertDescription>
    </Alert>
  );
}
