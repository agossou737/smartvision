import { useTranslation } from "react-i18next";

export function App() {
  const { t } = useTranslation();
  return <h1 className="font-heading text-2xl">{t("common.app.name")}</h1>;
}
