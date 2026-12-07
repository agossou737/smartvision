import { render, screen } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import { useLiveStore } from "@/features/live-state/useLiveStore";
import { EventFeed } from "./EventFeed";

beforeEach(() => useLiveStore.setState({ vehicleEvents: {} }));

test("a store event renders as number, state and previous state", () => {
  useLiveStore.setState({ vehicleEvents: { 3: [{ type: "VEHICLE_DRIVING", camera_id: 3, session_id: "s", display_number: 4, state: "DRIVING", previous_state: "STOPPED", occurred_at: "2026-12-07T10:43:41Z" }] } });
  render(<EventFeed cameraId={3} />);
  expect(screen.getByRole("listitem")).toHaveTextContent("#004 en circulation");
  expect(screen.getByText("avant : arrêté")).toBeInTheDocument();
});

test("no event yet shows the empty state", () => {
  render(<EventFeed cameraId={3} />);
  expect(screen.getByText("Aucun changement d'état reçu pour cette caméra.")).toBeInTheDocument();
});
