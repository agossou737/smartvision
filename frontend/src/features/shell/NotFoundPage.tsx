import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { PageTitle } from "@/components/PageTitle";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader } from "@/components/ui/empty";

export function NotFoundPage() {
  const { t } = useTranslation();
  return (
    <Empty>
      <EmptyHeader>
        <PageTitle>{t("shell.not_found_title")}</PageTitle>
        <EmptyDescription className="text-base">{t("shell.not_found_text")}</EmptyDescription>
      </EmptyHeader>
      <Button asChild className="min-h-11">
        <Link to="/cameras">{t("shell.back_to_cameras")}</Link>
      </Button>
    </Empty>
  );
}
