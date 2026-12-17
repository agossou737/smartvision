import { describe, expect, it } from "vitest";
import type { CameraFormValues } from "@/api/mappers";
import { cameraSchema } from "./cameraSchema";
import source from "./cameraSchema.ts?raw";

const valid: CameraFormValues = {
  code: "QA-FORM-01",
  name: "Entrée nord",
  location: "",
  description: "",
  source_type: "RTSP",
  source_url: "rtsp://viewer:pw@cam.test.invalid:554/flux1",
  camera_type: "",
  width: "1920",
  height: "1080",
  fps: "25",
};

/** The message key of each field that failed: the first issue of the field, as the form shows it. */
function errorsOf(values: Partial<CameraFormValues>, currentSourceType: "RTSP" | "FILE" | "WEBCAM" | null = null) {
  const result = cameraSchema(currentSourceType).safeParse({ ...valid, ...values });
  const errors: Record<string, string> = {};
  for (const issue of result.error?.issues ?? []) errors[issue.path.join(".")] ??= issue.message;
  return errors;
}

describe("cameraSchema", () => {
  it.each(["RM-004", "RM-005", "RM-006", "RM-007", "RM-008", "RM-009"])("carries the rule %s as a comment", (rule) => {
    expect(source).toMatch(new RegExp(`// ${rule}\\b`));
  });

  it("accepts a complete camera and turns the optional fields into API values", () => {
    const result = cameraSchema(null).safeParse(valid);
    expect(result.data).toEqual({
      ...valid,
      location: null,
      description: null,
      camera_type: null,
      width: 1920,
      height: 1080,
      fps: 25,
    });
  });

  it.each(["rtsp://", "rtsp:///flux1", "rtsp://viewer:pw@/flux1", "http://cam.test.invalid/flux1", "cam.test.invalid/flux1"])(
    "refuses the RTSP address %s, which has no rtsp scheme or no host",
    (source_url) => {
      expect(errorsOf({ source_url })).toEqual({ source_url: "cameras.form.errors.url_rtsp" });
    },
  );

  it.each(["rtsp://cam.test.invalid:70000/flux1", "rtsp://cam.test.invalid:0/flux1", "rtsp://cam.test.invalid:abc/flux1"])(
    "refuses the port of %s",
    (source_url) => {
      expect(errorsOf({ source_url })).toEqual({ source_url: "cameras.form.errors.url_port" });
    },
  );

  it("accepts rtsps, an IPv6 host and a password holding an @", () => {
    expect(errorsOf({ source_url: "rtsps://u:p@ss@[fd00::20]:8554/flux" })).toEqual({});
  });

  it("checks the RTSP rules only for an RTSP source", () => {
    expect(errorsOf({ source_type: "FILE", source_url: "/data/videos/parking nord.mp4" })).toEqual({});
    expect(errorsOf({ source_type: "WEBCAM", source_url: "0" })).toEqual({});
  });

  it("asks for a source type and, on creation, an address", () => {
    expect(errorsOf({ source_type: "", source_url: "" })).toEqual({
      source_type: "cameras.form.errors.source_type_required",
      source_url: "cameras.form.errors.url_required",
    });
  });

  it("keeps the current address when the URL is left empty on edit", () => {
    expect(errorsOf({ source_url: "" }, "RTSP")).toEqual({});
  });

  it("refuses a change of source type without a new address on edit, as the server does", () => {
    expect(errorsOf({ source_type: "FILE", source_url: "" }, "RTSP")).toEqual({
      source_url: "cameras.form.errors.url_required_on_type_change",
    });
  });

  it("refuses an address over 2000 characters", () => {
    expect(errorsOf({ source_type: "FILE", source_url: `/${"a".repeat(2000)}` })).toEqual({
      source_url: "cameras.form.errors.url_too_long",
    });
  });

  it("checks the code only on creation", () => {
    expect(errorsOf({ code: "" })).toEqual({ code: "cameras.form.errors.code_required" });
    expect(errorsOf({ code: "PARKING NORD" })).toEqual({ code: "cameras.form.errors.code_format" });
    expect(errorsOf({ code: "" }, "RTSP")).toEqual({});
  });

  it("checks the name and the lengths of the free texts", () => {
    expect(errorsOf({ name: "  " })).toEqual({ name: "cameras.form.errors.name_required" });
    expect(
      errorsOf({ name: "n".repeat(121), location: "l".repeat(201), camera_type: "t".repeat(61), description: "d".repeat(2001) }),
    ).toEqual({
      name: "cameras.form.errors.name_too_long",
      location: "cameras.form.errors.location_too_long",
      camera_type: "cameras.form.errors.camera_type_too_long",
      description: "cameras.form.errors.description_too_long",
    });
  });

  it("wants dimensions above 0 and a rate above 0 and at most 240", () => {
    expect(errorsOf({ width: "0", height: "00", fps: "240.5" })).toEqual({
      width: "cameras.form.errors.positive_integer",
      height: "cameras.form.errors.positive_integer",
      fps: "cameras.form.errors.fps_range",
    });
    expect(errorsOf({ fps: "0" })).toEqual({ fps: "cameras.form.errors.fps_range" });
    expect(errorsOf({ fps: "." })).toEqual({ fps: "cameras.form.errors.fps_range" });
    expect(errorsOf({ fps: "29.97", width: "", height: "" })).toEqual({});
  });
});
