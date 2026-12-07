import { z } from "zod";

// Mirrors backend/app/schemas/cameras.py FILE_SOURCE: relative .mp4 under the media folder, no "..", no space.
const FILE_SOURCE = /^(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*\.mp4$/;

// F6: sources are RTSP or MP4 files (webcam postponed); editing leaves the source empty to keep the stored one.
export function cameraSchema(editing: boolean) {
  return z
    .object({
      code: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/, { message: "cameras.errors.code" }),
      name: z.string().trim().min(1, { message: "errors.required" }).max(120, { message: "errors.too_long" }),
      location: z.string().max(200, { message: "errors.too_long" }),
      description: z.string().max(2000, { message: "errors.too_long" }),
      source_type: z.enum(["RTSP", "FILE"]),
      source_url: z.string().trim().max(2000, { message: "errors.too_long" }),
    })
    .superRefine((values, context) => {
      const url = values.source_url;
      if (!url) {
        if (!editing) context.addIssue({ code: "custom", path: ["source_url"], message: "errors.required" });
        return;
      }
      if (values.source_type === "RTSP" && !/^rtsps?:\/\/[^/\s]+/.test(url)) {
        context.addIssue({ code: "custom", path: ["source_url"], message: "cameras.errors.rtsp" });
      }
      if (values.source_type === "FILE" && !FILE_SOURCE.test(url)) {
        context.addIssue({ code: "custom", path: ["source_url"], message: "cameras.errors.file" });
      }
    });
}

export type CameraValues = z.infer<ReturnType<typeof cameraSchema>>;
