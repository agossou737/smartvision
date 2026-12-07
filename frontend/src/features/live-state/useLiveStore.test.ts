import { QueryClient } from "@tanstack/react-query";
import { beforeEach, expect, test } from "vitest";
import { routeMessage, useLiveStore } from "./useLiveStore";

beforeEach(() => useLiveStore.setState({ vehicleEvents: {} }));

const event = (camera_id: number, n: number) => ({ type: "VEHICLE_PARKED", camera_id, session_id: `s${n}`, display_number: n, state: "PARKED", occurred_at: "2026-12-07T10:00:00Z" });

test("an ALERT_UPDATED message invalidates the alerts queries", () => {
  const client = new QueryClient();
  client.setQueryData(["alerts", "open-count"], { items: [] });
  routeMessage({ type: "ALERT_UPDATED", alert: { id: 1 } }, client);
  expect(client.getQueryState(["alerts", "open-count"])?.isInvalidated).toBe(true);
});

test("vehicle events keep the last 100 per camera, newest first", () => {
  const client = new QueryClient();
  for (let n = 1; n <= 105; n++) routeMessage(event(3, n), client);
  routeMessage(event(4, 1), client);
  const { vehicleEvents } = useLiveStore.getState();
  expect(vehicleEvents[3]).toHaveLength(100);
  expect(vehicleEvents[3][0].display_number).toBe(105);
  expect(vehicleEvents[4]).toHaveLength(1);
});
