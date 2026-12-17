import { describe, expect, it } from "vitest";
import { toMe } from "./mappers";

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
