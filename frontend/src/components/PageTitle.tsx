import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";

/** The page h1: names the tab and takes the focus when the page opens (ECR-001, accessibility). */
export function PageTitle({ children, className }: { children: string; className?: string }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    document.title = t("common.page_title", { page: children });
    ref.current?.focus();
  }, [children, t]);
  return (
    <h1 ref={ref} tabIndex={-1} className={cn("text-2xl font-semibold outline-none", className)}>
      {children}
    </h1>
  );
}
