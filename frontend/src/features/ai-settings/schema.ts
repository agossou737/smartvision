import { z } from "zod";
import type { components } from "@/api/schema";

export type AiConfigurationWrite = components["schemas"]["AiConfigurationWrite"];
type Group = "detection" | "behavior" | "display";
type NumberField = { name: string; group: Group; check(value: number): boolean; message: string; integer?: boolean };

// Bounds copied from backend/app/schemas/ai_configurations.py (which mirrors the engine).
export const NUMBER_FIELDS: NumberField[] = [
  { name: "confidence", group: "detection", check: (v) => v > 0 && v < 1, message: "aiSettings.errors.open_unit" },
  { name: "image_size", group: "detection", integer: true, check: (v) => Number.isInteger(v) && v >= 320 && v <= 1920 && v % 32 === 0, message: "aiSettings.errors.image_size" },
  { name: "analysis_fps", group: "detection", check: (v) => v > 0 && v <= 30, message: "aiSettings.errors.fps" },
  { name: "min_area_ratio", group: "detection", check: (v) => v >= 0 && v < 1, message: "aiSettings.errors.ratio" },
  { name: "lost_tolerance", group: "behavior", check: (v) => v > 0 && v <= 60, message: "aiSettings.errors.lost_tolerance" },
  { name: "min_observation", group: "behavior", check: (v) => v > 0, message: "aiSettings.errors.positive" },
  { name: "window", group: "behavior", check: (v) => v > 0, message: "aiSettings.errors.positive" },
  { name: "move_speed", group: "behavior", check: (v) => v > 0, message: "aiSettings.errors.positive" },
  { name: "still_speed", group: "behavior", check: (v) => v > 0, message: "aiSettings.errors.positive" },
  { name: "still_radius", group: "behavior", check: (v) => v > 0, message: "aiSettings.errors.positive" },
  { name: "move_confirm", group: "behavior", check: (v) => v >= 0, message: "aiSettings.errors.non_negative" },
  { name: "stop_confirm", group: "behavior", check: (v) => v >= 0, message: "aiSettings.errors.non_negative" },
  { name: "park_time", group: "behavior", check: (v) => v > 0, message: "aiSettings.errors.positive" },
  { name: "park_time_in_zone", group: "behavior", check: (v) => v > 0, message: "aiSettings.errors.positive" },
  { name: "min_quality", group: "behavior", check: (v) => v > 0 && v <= 1, message: "aiSettings.errors.unit" },
  { name: "smoothing", group: "behavior", check: (v) => v > 0 && v <= 1, message: "aiSettings.errors.unit" },
  { name: "trace_length", group: "display", integer: true, check: (v) => Number.isInteger(v) && v >= 0 && v <= 300, message: "aiSettings.errors.trace" },
];
export const MODELS = ["yolo11n", "yolo11s", "yolo11m"] as const;
export const CLASSES = ["car", "motorcycle", "bus", "truck"] as const;

// French users type a decimal comma; the API wants a number.
const decimal = (field: NumberField) =>
  z.string().trim().transform((raw, context) => {
    const value = Number(raw.replace(",", "."));
    if (raw === "" || !Number.isFinite(value)) {
      context.addIssue({ code: "custom", message: "aiSettings.errors.number" });
      return z.NEVER;
    }
    if (!field.check(value)) {
      context.addIssue({ code: "custom", message: field.message });
      return z.NEVER;
    }
    return value;
  });

export const aiSchema = z
  .object({
    model_name: z.enum(MODELS),
    classes: z.array(z.enum(CLASSES)).min(1, { message: "aiSettings.errors.classes" }),
    show_confidence: z.boolean(),
    ...Object.fromEntries(NUMBER_FIELDS.map((field) => [field.name, decimal(field)])),
  })
  .superRefine((values, context) => {
    const { still_speed: still, move_speed: move } = values as Record<string, unknown>;
    // The engine's state machine needs a gap between "still" and "moving" (BehaviorConfig).
    if (typeof still === "number" && typeof move === "number" && still >= move) {
      context.addIssue({ code: "custom", path: ["still_speed"], message: "aiSettings.errors.still_speed" });
    }
  });

export type AiFormInput = { model_name: (typeof MODELS)[number]; classes: (typeof CLASSES)[number][]; show_confidence: boolean } & Record<string, string>;

export function toForm(config: AiConfigurationWrite): AiFormInput {
  const groups = config as unknown as Record<Group, Record<string, unknown>>;
  return {
    ...Object.fromEntries(NUMBER_FIELDS.map((field) => [field.name, String(groups[field.group]?.[field.name] ?? "")])),
    model_name: config.model_name ?? "yolo11n",
    classes: (config.detection?.classes ?? [...CLASSES]) as AiFormInput["classes"],
    show_confidence: config.display?.show_confidence ?? true,
  } as AiFormInput;
}

export function toBody(values: Record<string, unknown>): AiConfigurationWrite {
  const body: Record<Group, Record<string, unknown>> = { detection: { classes: values.classes }, behavior: {}, display: { show_confidence: values.show_confidence } };
  for (const field of NUMBER_FIELDS) body[field.group][field.name] = values[field.name];
  return { model_name: values.model_name, ...body } as unknown as AiConfigurationWrite;
}
