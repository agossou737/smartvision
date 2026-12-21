import { describe, expect, it } from "vitest";
import { type CameraDraft, toCameraForm, toCameraRow, toCameraUpdate, toMe } from "./mappers";

const payload = (roles: string[], display_name: string | null = "Awa Dossou") => ({
  username: "adossou",
  display_name,
  roles,
  camera_ids: [1, 2],
});

describe("toMe", () => {
  it.each([
    ["SUPER_ADMIN", "Super administrateur", true],
    ["ADMIN", "Administrateur", true],
    ["SUPERVISOR", "Superviseur", false],
    ["OPERATOR", "Opérateur", false],
  ])("maps %s to its French label and capabilities", (role, label, canManage) => {
    expect(toMe(payload([role]))).toEqual({
      username: "adossou",
      displayName: "Awa Dossou",
      role,
      roleLabel: label,
      canManageCameras: canManage,
    });
  });

  it("shows the highest role when the account has several", () => {
    expect(toMe(payload(["OPERATOR", "ADMIN", "SUPERVISOR"])).roleLabel).toBe("Administrateur");
  });

  it("maps an account without a Smart Vision role to no role and no capability", () => {
    expect(toMe(payload(["AI_ENGINE"]))).toMatchObject({ role: null, roleLabel: "", canManageCameras: false });
    expect(toMe(payload([]))).toMatchObject({ role: null, canManageCameras: false });
  });

  it("falls back to the username when there is no display name", () => {
    expect(toMe(payload(["OPERATOR"], null)).displayName).toBe("adossou");
  });

  it("rejects a payload that is not a user", () => {
    expect(() => toMe({ roles: "ADMIN" })).toThrow();
  });
});

const camera = {
  id: 7,
  code: "CAM-N01",
  name: "Entrée nord",
  source_type: "RTSP",
  host: "cam.test.invalid:554",
  location: "Portail nord",
  description: null,
  camera_type: null,
  width: null,
  height: null,
  fps: null,
  status: "UNKNOWN",
  status_detail: null,
  is_enabled: true,
  status_changed_at: null,
  created_at: "2026-12-17T08:00:00Z",
  updated_at: "2026-12-17T08:00:00Z",
};

describe("toCameraRow", () => {
  it("maps a camera to its row with the French source label and the host", () => {
    expect(toCameraRow(camera)).toEqual({
      id: 7,
      code: "CAM-N01",
      name: "Entrée nord",
      sourceLabel: "Caméra IP (RTSP)",
      host: "cam.test.invalid:554",
      location: "Portail nord",
      isEnabled: true,
    });
  });

  it("never re-exposes a source URL, even when the payload carries one", () => {
    const leaky = { ...camera, source_url: "rtsp://viewer:s3cret@cam.test.invalid/stream" };
    const row = JSON.stringify(toCameraRow(leaky));
    expect(row).not.toContain("rtsp://");
    expect(row).not.toContain("s3cret");
  });

  it.each([
    ["FILE", "Fichier vidéo"],
    ["WEBCAM", "Webcam"],
  ])("labels a %s source", (source_type, label) => {
    expect(toCameraRow({ ...camera, source_type, host: null }).sourceLabel).toBe(label);
  });
});

describe("toCameraForm", () => {
  it("fills the form from the camera, the URL field empty and the host kept as context (RM-007)", () => {
    const leaky = { ...camera, width: 1920, height: null, fps: "25.00", source_url: "rtsp://viewer:s3cret@cam.test.invalid/stream" };
    const form = toCameraForm(leaky);
    expect(form).toEqual({
      id: 7,
      code: "CAM-N01",
      name: "Entrée nord",
      sourceType: "RTSP",
      sourceLabel: "Caméra IP (RTSP)",
      host: "cam.test.invalid:554",
      isEnabled: true,
      values: {
        code: "CAM-N01",
        name: "Entrée nord",
        location: "Portail nord",
        description: "",
        source_type: "RTSP",
        source_url: "",
        camera_type: "",
        width: "1920",
        height: "",
        fps: "25",
      },
    });
    expect(JSON.stringify(form)).not.toContain("s3cret");
  });
});

describe("toCameraUpdate", () => {
  const draft: CameraDraft = {
    code: "CAM-N01",
    name: "Entrée nord, portail",
    location: null,
    description: null,
    source_type: "RTSP",
    source_url: "",
    camera_type: null,
    width: null,
    height: 1080,
    fps: null,
  };

  it("sends only the changed fields, never the code, and no source_url when the URL is empty", () => {
    expect(toCameraUpdate(draft, { code: true, name: true, height: true })).toEqual({ name: "Entrée nord, portail", height: 1080 });
  });

  it("sends null for an optional field the user emptied", () => {
    expect(toCameraUpdate(draft, { location: true, width: true })).toEqual({ location: null, width: null });
  });

  it("sends a new URL, with the new type when the type changed", () => {
    const changed: CameraDraft = { ...draft, source_type: "FILE", source_url: "/srv/test-videos/quai.mp4" };
    expect(toCameraUpdate(changed, { source_type: true, source_url: true })).toEqual({
      source_type: "FILE",
      source_url: "/srv/test-videos/quai.mp4",
    });
  });
});
