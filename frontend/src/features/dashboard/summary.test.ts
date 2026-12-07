import { expect, test } from "vitest";
import { summarizeSpaces } from "./summary";

const space = (id: number, status: string) => ({ id, camera_id: 3, label: `S0${id}`, zone_id: null, polygon: [], status });

test("free, occupied and unavailable are counted, the rate excludes unavailable spaces", () => {
  const statuses = ["UNAVAILABLE", "UNAVAILABLE", "OCCUPIED", "OCCUPIED", "OCCUPIED", "OCCUPIED", "FREE", "FREE", "FREE"];
  expect(summarizeSpaces(statuses.map((status, i) => space(i + 1, status)))).toEqual({ free: 3, occupied: 4, unavailable: 2, total: 9, occupancyRate: 4 / 7 });
});

test("no available space gives a zero rate", () => {
  expect(summarizeSpaces([]).occupancyRate).toBe(0);
  expect(summarizeSpaces([space(1, "UNAVAILABLE")]).occupancyRate).toBe(0);
});
