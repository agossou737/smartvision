import { expect, test } from "vitest";
import { canWrite, isSuperAdmin, navigationFor } from "./navigation";

const paths = (roles: Parameters<typeof navigationFor>[0]) => navigationFor(roles).map((item) => item.to);
const base = ["/", "/live", "/cameras", "/history", "/alerts"];

test("an operator sees the five shared entries", () => {
  expect(paths(["OPERATOR"])).toEqual(base);
});

test("an admin also sees the AI settings", () => {
  expect(paths(["ADMIN"])).toEqual([...base, "/settings/ai"]);
});

test("a super admin also sees users and audit", () => {
  expect(paths(["SUPER_ADMIN"])).toEqual([...base, "/settings/ai", "/users", "/audit"]);
});

test("only the alerts entry carries the open alerts badge", () => {
  expect(navigationFor(["OPERATOR"]).filter((item) => item.badge).map((item) => item.to)).toEqual(["/alerts"]);
});

test("write and super admin rights follow the roles", () => {
  expect([canWrite(["SUPERVISOR"]), canWrite(["ADMIN"]), canWrite(["SUPER_ADMIN"])]).toEqual([false, true, true]);
  expect([isSuperAdmin(["ADMIN"]), isSuperAdmin(["SUPER_ADMIN"])]).toEqual([false, true]);
});
