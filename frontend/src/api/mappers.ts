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
