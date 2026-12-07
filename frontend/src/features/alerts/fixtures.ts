export const alert = (overrides: Record<string, unknown> = {}) => ({
  id: 7, camera_id: 3, event_id: 11, session_id: null, alert_type: "RESTRICTED_ZONE_VIOLATION", severity: "HIGH",
  description: null, snapshot_path: null, status: "NEW", raised_at: "2026-12-07T09:30:00Z",
  acknowledged_by: null, acknowledged_at: null, resolved_by: null, resolved_at: null,
  ...overrides,
});
