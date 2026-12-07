export const effective = (overrides: Record<string, unknown> = {}) => ({
  model_name: "yolo11n",
  detection: { confidence: 0.35, image_size: 640, analysis_fps: 10, classes: ["car", "motorcycle", "bus", "truck"], min_area_ratio: 0 },
  behavior: {
    lost_tolerance: 3, min_observation: 1.5, window: 2, move_speed: 0.25, still_speed: 0.08, still_radius: 0.15,
    move_confirm: 1, stop_confirm: 1, park_time: 60, park_time_in_zone: 20, min_quality: 0.4, smoothing: 0.5,
  },
  display: { show_confidence: true, trace_length: 30 },
  source: "global",
  version: 2,
  ...overrides,
});
