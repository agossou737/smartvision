import { z } from "zod";
import i18n from "@/i18n";
import type { components } from "./schema";

// Ordered from the highest role down: the first one the account holds is shown.
const role = z.enum(["SUPER_ADMIN", "ADMIN", "SUPERVISOR", "OPERATOR"]);
export type Role = z.infer<typeof role>;

// GET /me is untyped in the contract (a plain dict), so its shape is checked here.
const mePayload = z.object({
  username: z.string(),
  display_name: z.string().nullish(),
  roles: z.array(z.string()),
});

export type MeView = {
  username: string;
  displayName: string;
  role: Role | null;
  roleLabel: string;
  canManageCameras: boolean;
};

export function toMe(payload: unknown): MeView {
  const me = mePayload.parse(payload);
  const highest = role.options.find((r) => me.roles.includes(r)) ?? null;
  return {
    username: me.username,
    displayName: me.display_name || me.username,
    role: highest,
    // shell.roles.SUPER_ADMIN, shell.roles.ADMIN, shell.roles.SUPERVISOR, shell.roles.OPERATOR
    roleLabel: highest ? i18n.t(`shell.roles.${highest}`) : "",
    canManageCameras: highest === "SUPER_ADMIN" || highest === "ADMIN",
  };
}

export type CameraRow = {
  id: number;
  code: string;
  name: string;
  sourceLabel: string;
  host: string | null;
  location: string | null;
  isEnabled: boolean;
};

// Fields are picked one by one so a source URL in the payload can never reach the screen (RM-007).
export function toCameraRow(camera: components["schemas"]["CameraRead"]): CameraRow {
  return {
    id: camera.id,
    code: camera.code,
    name: camera.name,
    // cameras.source_types.RTSP, cameras.source_types.FILE, cameras.source_types.WEBCAM
    sourceLabel: i18n.t(`cameras.source_types.${camera.source_type}`, { defaultValue: camera.source_type }),
    host: camera.host,
    location: camera.location,
    isEnabled: camera.is_enabled,
  };
}

export const sourceTypes = z.enum(["RTSP", "FILE", "WEBCAM"]);
export type SourceType = z.infer<typeof sourceTypes>;

/** What the camera form holds: every input as typed, `source_type` empty until chosen. */
export type CameraFormValues = {
  code: string;
  name: string;
  location: string;
  description: string;
  source_type: SourceType | "";
  source_url: string;
  camera_type: string;
  width: string;
  height: string;
  fps: string;
};

/** The validated form, in API values: empty optional fields are null, an empty URL on edit keeps the stored one. */
export type CameraDraft = {
  code: string;
  name: string;
  location: string | null;
  description: string | null;
  source_type: SourceType;
  source_url: string;
  camera_type: string | null;
  width: number | null;
  height: number | null;
  fps: number | null;
};

export type CameraEditView = {
  id: number;
  code: string;
  name: string;
  sourceType: SourceType;
  sourceLabel: string;
  host: string | null;
  isEnabled: boolean;
  values: CameraFormValues;
};

// The URL field starts empty: the API never returns the address and the form never shows it (RM-007).
export function toCameraForm(camera: components["schemas"]["CameraRead"]): CameraEditView {
  const sourceType = sourceTypes.parse(camera.source_type);
  const text = (value: string | number | null) => (value === null ? "" : String(value));
  return {
    id: camera.id,
    code: camera.code,
    name: camera.name,
    sourceType,
    sourceLabel: i18n.t(`cameras.source_types.${sourceType}`),
    host: camera.host,
    isEnabled: camera.is_enabled,
    values: {
      code: camera.code,
      name: camera.name,
      location: text(camera.location),
      description: text(camera.description),
      source_type: sourceType,
      source_url: "",
      camera_type: text(camera.camera_type),
      width: text(camera.width),
      height: text(camera.height),
      // the API sends the decimal as "25.00"
      fps: camera.fps === null ? "" : String(Number(camera.fps)),
    },
  };
}

/** PATCH body: the fields the user changed, never the code (read-only after creation, RM-004), a URL only when typed (RM-007). */
export function toCameraUpdate(
  draft: CameraDraft,
  changed: Partial<Record<keyof CameraDraft, boolean>>,
): components["schemas"]["CameraUpdate"] {
  return {
    ...(changed.name && { name: draft.name }),
    ...(changed.location && { location: draft.location }),
    ...(changed.description && { description: draft.description }),
    ...(changed.source_type && { source_type: draft.source_type }),
    ...(draft.source_url !== "" && { source_url: draft.source_url }),
    ...(changed.camera_type && { camera_type: draft.camera_type }),
    ...(changed.width && { width: draft.width }),
    ...(changed.height && { height: draft.height }),
    ...(changed.fps && { fps: draft.fps }),
  };
}
