import { useTranslation } from "react-i18next";
import { PageTitle } from "@/components/PageTitle";

// shortcut: title only so the "Caméras" entry is not a dead link, Task 5 builds ECR-003 here
export function CameraListPage() {
  const { t } = useTranslation();
  return <PageTitle>{t("cameras.title")}</PageTitle>;
}
