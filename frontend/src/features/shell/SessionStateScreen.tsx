import { useTranslation } from "react-i18next";
import { PageTitle } from "@/components/PageTitle";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader } from "@/components/ui/empty";

type Props = {
  title: string;
  text?: string;
  action?: { label: string; onClick: () => void };
};

/** ECR-002: a full page without the shell, one message and at most one action. */
export function SessionStateScreen({ title, text, action }: Props) {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="flex h-14 items-center border-b px-4 md:px-6">
        <p className="text-base font-semibold">{t("common.app_name")}</p>
      </header>
      <main className="flex flex-1 flex-col px-4 py-8 md:justify-center">
        <Empty
          role={action ? "alert" : "status"}
          className="flex-none items-start p-0 text-left md:items-center md:text-center"
        >
          <EmptyHeader className="max-w-xl items-start md:items-center">
            <PageTitle>{title}</PageTitle>
            {text && <EmptyDescription className="text-base">{text}</EmptyDescription>}
          </EmptyHeader>
          {action && (
            <Button onClick={action.onClick} className="min-h-11 w-full md:w-auto">
              {action.label}
            </Button>
          )}
        </Empty>
      </main>
    </div>
  );
}
