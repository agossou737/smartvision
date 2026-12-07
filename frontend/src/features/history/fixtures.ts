let counter = 0;
export const session = (overrides: Record<string, unknown> = {}) => ({
  id: `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`,
  camera_id: 3,
  display_number: 4,
  category: "car",
  state: "PARKED",
  max_confidence: "0.91",
  first_seen_at: "2026-12-07T08:00:00Z",
  last_seen_at: "2026-12-07T09:02:05Z",
  parked_since: "2026-12-07T08:01:00Z",
  parked_seconds: 3665,
  events_count: 2,
  closed_at: null,
  ...overrides,
});
