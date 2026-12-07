import type { TFunction } from "i18next";

// Hand-built so every browser reads "1 h 2 min 5 s" (Intl.DurationFormat output differs and is missing in some).
export function formatDuration(totalSeconds: number, t: TFunction): string {
  const total = Math.max(0, Math.round(totalSeconds));
  const parts = [
    [Math.floor(total / 3600), "history.duration.hours"],
    [Math.floor((total % 3600) / 60), "history.duration.minutes"],
    [total % 60, "history.duration.seconds"],
  ] as const;
  const shown = parts.filter(([value]) => value > 0).map(([value, key]) => t(key, { count: value }));
  return shown.length ? shown.join(" ") : t("history.duration.seconds", { count: 0 });
}
