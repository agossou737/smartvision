import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { STATE_DOT } from "@/features/live/states";
import { cn } from "@/lib/utils";

export function SessionState({ state }: { state: string }) {
  const { t } = useTranslation();
  return (
    <Badge variant="outline" className="gap-1.5">
      <span aria-hidden className={cn("size-2 rounded-full", STATE_DOT[state] ?? STATE_DOT.UNKNOWN)} />
      {/* live.states_title.PARKED, .DRIVING, .STOPPED, .UNKNOWN */}
      {t(`live.states_title.${state}`, { defaultValue: state })}
    </Badge>
  );
}

export const vehicleNumber = (n: number) => `#${String(n).padStart(3, "0")}`;
export const presenceSeconds = (session: { first_seen_at: string; last_seen_at: string }) =>
  (new Date(session.last_seen_at).getTime() - new Date(session.first_seen_at).getTime()) / 1000;
