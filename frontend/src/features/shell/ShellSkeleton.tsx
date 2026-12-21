import { useTranslation } from "react-i18next";
import { Skeleton } from "@/components/ui/skeleton";

/** ECR-001 loading state, shown while GET /me runs. */
export function ShellSkeleton() {
  const { t } = useTranslation();
  return (
    <div role="status" className="flex min-h-dvh bg-background">
      <span className="sr-only">{t("session.connecting")}</span>
      <div className="hidden w-64 flex-col gap-4 border-r bg-sidebar p-4 md:flex">
        <Skeleton className="h-6 w-32" />
        <Skeleton className="h-8 w-full" />
      </div>
      <div className="flex flex-1 flex-col">
        <div className="flex h-14 items-center gap-4 border-b px-4">
          <Skeleton className="size-7" />
          <Skeleton className="h-5 w-24" />
          <Skeleton className="ml-auto h-10 w-36" />
        </div>
        <div className="flex flex-col gap-4 p-4 md:p-6">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-40 w-full" />
        </div>
      </div>
    </div>
  );
}
