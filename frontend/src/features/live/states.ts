// Vehicle states of docs/01 F3, with the same hues the engine draws on the annotated stream.
export const VEHICLE_STATES = ["PARKED", "DRIVING", "STOPPED", "UNKNOWN"] as const;
export const STATE_DOT: Record<string, string> = {
  PARKED: "bg-state-parked",
  DRIVING: "bg-state-driving",
  STOPPED: "bg-state-stopped",
  UNKNOWN: "bg-state-unknown",
};
