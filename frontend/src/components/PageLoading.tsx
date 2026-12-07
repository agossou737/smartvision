import { useTranslation } from "react-i18next";

export function PageLoading() {
  const { t } = useTranslation();
  return <p role="status" className="p-6 text-muted-foreground">{t("common.loading")}</p>;
}
