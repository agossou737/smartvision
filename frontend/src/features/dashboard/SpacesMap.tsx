import { useTranslation } from "react-i18next";
import type { Camera } from "@/features/cameras/queries";
import type { Space, Zone } from "@/features/zones/queries";
import { cn } from "@/lib/utils";
import { summarizeSpaces } from "./summary";

export type CameraLayout = { camera: Camera; zones: Zone[]; spaces: Space[] };

const CELL: Record<string, string> = {
  FREE: "border-space-free bg-space-free/35 font-medium",
  OCCUPIED: "border-space-occupied/55 bg-card text-muted-foreground",
  UNAVAILABLE: "border-dashed border-space-unavailable bg-muted text-muted-foreground",
};

// The memorable element of ECR-001: every space as a cell, free ones carrying the colour.
export function SpacesMap({ layouts }: { layouts: CameraLayout[] }) {
  const { t } = useTranslation();
  const groups = layouts.flatMap(({ camera, zones, spaces }) => {
    const byZone = [...zones.map((zone) => ({ key: `${camera.id}-${zone.id}`, name: zone.name, spaces: spaces.filter((space) => space.zone_id === zone.id) })),
      { key: `${camera.id}-none`, name: t("dashboard.no_zone"), spaces: spaces.filter((space) => !zones.some((zone) => zone.id === space.zone_id)) }];
    return byZone.filter((group) => group.spaces.length > 0).map((group) => ({ ...group, name: t("dashboard.group", { camera: camera.name, zone: group.name }) }));
  });
  return (
    <div className="flex flex-col gap-4">
      {groups.map((group) => {
        const summary = summarizeSpaces(group.spaces);
        return (
          <div key={group.key} className="flex flex-col gap-2">
            <div className="flex justify-between gap-2 text-sm">
              <span className="min-w-0 truncate">{group.name}</span>
              <span className="shrink-0 font-mono text-muted-foreground">{t("dashboard.group_free", { free: summary.free, total: summary.total })}</span>
            </div>
            <ul aria-label={t("dashboard.spaces_of", { name: group.name })} className="flex flex-wrap gap-1">
              {group.spaces.map((space) => (
                // dashboard.space.FREE, .OCCUPIED, .UNAVAILABLE
                <li key={space.id} aria-label={t(`dashboard.space.${space.status}`, { label: space.label, defaultValue: space.label })}
                  className={cn("grid h-8 w-11 place-items-center rounded-sm border font-mono text-xs", CELL[space.status] ?? CELL.FREE)}>
                  <span aria-hidden>{space.label}</span>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      <ul aria-hidden className="flex flex-wrap gap-4 text-sm text-muted-foreground">
        {(["FREE", "OCCUPIED", "UNAVAILABLE"] as const).map((status) => (
          <li key={status} className="inline-flex items-center gap-1.5">
            <span className={cn("h-3 w-4 rounded-xs border", CELL[status])} />
            {/* dashboard.legend.FREE, .OCCUPIED, .UNAVAILABLE */}
            {t(`dashboard.legend.${status}`)}
          </li>
        ))}
      </ul>
    </div>
  );
}
