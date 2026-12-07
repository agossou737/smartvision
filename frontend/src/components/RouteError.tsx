import { useTranslation } from "react-i18next";
import { isRouteErrorResponse, useRouteError } from "react-router";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export function RouteError() {
  const { t } = useTranslation();
  const error = useRouteError();
  const notFound = isRouteErrorResponse(error) && error.status === 404;
  return (
    <Alert variant="destructive" className="max-w-prose">
      <AlertTitle>{t(notFound ? "errors.not_found_title" : "errors.page_title")}</AlertTitle>
      <AlertDescription>
        <p>{t(notFound ? "errors.not_found_body" : "errors.page_body")}</p>
        {!notFound && <Button variant="outline" className="mt-2 min-h-11" onClick={() => window.location.reload()}>{t("common.retry")}</Button>}
      </AlertDescription>
    </Alert>
  );
}
