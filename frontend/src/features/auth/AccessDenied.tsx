import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";

export function AccessDenied({ onLogout }: { onLogout: () => void }) {
  const { t } = useTranslation();
  return (
    <main className="mx-auto flex min-h-dvh max-w-prose flex-col justify-center gap-4 p-6">
      <h1 className="font-heading text-2xl">{t("common.auth.denied_title")}</h1>
      <p className="text-muted-foreground">{t("common.auth.denied_body")}</p>
      <Button className="min-h-11 self-start" onClick={onLogout}>{t("common.auth.logout")}</Button>
    </main>
  );
}
