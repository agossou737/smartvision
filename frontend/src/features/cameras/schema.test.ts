import { expect, test } from "vitest";
import { cameraSchema } from "./schema";

const valid = { code: "cam-1", name: "Entrée", location: "", description: "", source_type: "RTSP", source_url: "rtsp://10.0.0.5:554/live" } as const;
const issues = (values: object, editing = false) =>
  cameraSchema(editing).safeParse({ ...valid, ...values }).error?.issues.map((issue) => `${issue.path.join(".")}:${issue.message}`) ?? [];

test("a valid RTSP camera passes", () => {
  expect(issues({})).toEqual([]);
});

test("the code allows letters, digits, dash and underscore only", () => {
  expect(issues({ code: "cam 1" })).toEqual(["code:cameras.errors.code"]);
});

test("an RTSP source needs rtsp or rtsps", () => {
  expect(issues({ source_url: "http://x/live" })).toEqual(["source_url:cameras.errors.rtsp"]);
  expect(issues({ source_url: "rtsps://x/live" })).toEqual([]);
});

test("a FILE source is a relative mp4 path without ..", () => {
  expect(issues({ source_type: "FILE", source_url: "../x.mp4" })).toEqual(["source_url:cameras.errors.file"]);
  expect(issues({ source_type: "FILE", source_url: "/abs/x.mp4" })).toEqual(["source_url:cameras.errors.file"]);
  expect(issues({ source_type: "FILE", source_url: "demo/parking.mp4" })).toEqual([]);
});

test("the source is required on creation and optional when editing", () => {
  expect(issues({ source_url: "" })).toEqual(["source_url:errors.required"]);
  expect(issues({ source_url: "" }, true)).toEqual([]);
});
