import type { QueryClient } from "@tanstack/react-query";
import { create } from "zustand";
import type { ServerMessage, SocketStatus } from "./socket";

// docs/02-architecture.md "Événements émis par le moteur"; pushed from phase 10 on (Ruling R3).
export type VehicleEvent = {
  type: string;
  camera_id: number;
  session_id: string;
  display_number: number;
  state: string;
  previous_state?: string;
  category?: string;
  zone_id?: number | null;
  parking_space_id?: number | null;
  occurred_at: string;
};

const EVENTS_PER_CAMERA = 100;

type LiveState = {
  status: SocketStatus;
  vehicleEvents: Record<number, VehicleEvent[]>;
  cameraIds: number[];
  watchCameras(ids: number[]): void;
};

export const useLiveStore = create<LiveState>()((set) => ({
  status: "connecting",
  vehicleEvents: {},
  cameraIds: [],
  watchCameras: (ids) => set({ cameraIds: ids }),
}));

export function routeMessage(message: ServerMessage, queryClient: QueryClient) {
  if (message.type === "ALERT_UPDATED") {
    void queryClient.invalidateQueries({ queryKey: ["alerts"] });
  } else if (message.type.startsWith("VEHICLE_") && typeof message.camera_id === "number") {
    const event = message as unknown as VehicleEvent;
    useLiveStore.setState((state) => ({
      vehicleEvents: { ...state.vehicleEvents, [event.camera_id]: [event, ...(state.vehicleEvents[event.camera_id] ?? [])].slice(0, EVENTS_PER_CAMERA) },
    }));
  }
}
