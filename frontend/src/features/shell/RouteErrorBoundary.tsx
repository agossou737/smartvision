import { useTranslation } from "react-i18next";
import { PageTitle } from "@/components/PageTitle";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader } from "@/components/ui/empty";

/** errorElement of every route: a render error stays inside its page. */
export function RouteErrorBoundary() {
  const { t } = useTranslation();
  return (
    <Empty role="alert">
      <EmptyHeader className="max-w-xl">
        <PageTitle>{t("shell.error_title")}</PageTitle>
        <EmptyDescription className="text-base">{t("shell.error_text")}</EmptyDescription>
      </EmptyHeader>
      <Button className="min-h-11" onClick={() => window.location.reload()}>
        {t("shell.reload")}
      </Button>
    </Empty>
  );
}
