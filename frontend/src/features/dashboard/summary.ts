import type { Space } from "@/features/zones/queries";

// The occupancy rate counts only spaces that can be used: occupied / (total - unavailable).
export function summarizeSpaces(spaces: Pick<Space, "status">[]) {
  const count = (status: string) => spaces.filter((space) => space.status === status).length;
  const occupied = count("OCCUPIED");
  const unavailable = count("UNAVAILABLE");
  const total = spaces.length;
  const available = total - unavailable;
  return { free: total - occupied - unavailable, occupied, unavailable, total, occupancyRate: available > 0 ? occupied / available : 0 };
}
