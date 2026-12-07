import type { components } from "@/api/schema";

export type Camera = components["schemas"]["CameraRead"];

export function camera(overrides: Partial<Camera> = {}): Camera {
  return {
    id: 3, code: "cam-visitors", name: "Parking visiteurs", source_type: "RTSP", host: "10.0.0.5:554",
    location: "Entrée sud", description: null, camera_type: null, width: 1280, height: 720, fps: null,
    status: "CONNECTING", status_detail: null, is_enabled: true, status_changed_at: null,
    created_at: "2026-12-01T08:00:00Z", updated_at: "2026-12-01T08:00:00Z",
    ...overrides,
  };
}
