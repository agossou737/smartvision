import { z } from "zod";
import { type SourceType, sourceTypes } from "@/api/mappers";

const key = (name: string) => `cameras.form.errors.${name}`;

/** Why an RTSP address is refused, read the way the server's `urlsplit` reads it (scheme, last `@`, host, port). */
function rtspProblem(url: string): "url_rtsp" | "url_port" | null {
  const match = /^rtsps?:\/\/([^/?#]*)/i.exec(url);
  if (!match) return "url_rtsp";
  const hostinfo = match[1].slice(match[1].lastIndexOf("@") + 1);
  const bracketed = /^\[([^\]]*)\](?::(.*))?$/.exec(hostinfo);
  const [host, port = ""] = bracketed ? [bracketed[1], bracketed[2]] : hostinfo.split(/:(.*)/s);
  if (!host) return "url_rtsp";
  if (port !== "" && !(/^\d+$/.test(port) && Number(port) >= 1 && Number(port) <= 65535)) return "url_port";
  return null;
}

const optionalText = (max: number, message: string) =>
  z
    .string()
    .trim()
    .max(max, { message: key(message) })
    .transform((v) => v || null);

const positiveInteger = z
  .string()
  .refine((v) => v === "" || (Number.isInteger(Number(v)) && Number(v) > 0), { message: key("positive_integer") })
  .transform((v) => (v === "" ? null : Number(v)));

/** The camera form (ECR-004); `currentSourceType` is the stored type on edit, null on creation. */
export const cameraSchema = (currentSourceType: SourceType | null) =>
  z
    .object({
      // RM-004: code de 1 à 40 caractères, lettres sans accent, chiffres, - et _ ; non modifiable après création
      code:
        currentSourceType === null
          ? z
              .string()
              .min(1, { message: key("code_required") })
              .max(40, { message: key("code_format") })
              .regex(/^[A-Za-z0-9_-]*$/, { message: key("code_format") })
          : z.string(),
      // RM-005: nom obligatoire, 120 caractères au plus
      name: z
        .string()
        .trim()
        .min(1, { message: key("name_required") })
        .max(120, { message: key("name_too_long") }),
      // RM-008: lieu 200, description 2 000, type 60 caractères au plus, tous facultatifs
      location: optionalText(200, "location_too_long"),
      description: optionalText(2000, "description_too_long"),
      camera_type: optionalText(60, "camera_type_too_long"),
      source_type: z.string().pipe(z.enum(sourceTypes.options, { message: key("source_type_required") })),
      // RM-006: 2 000 caractères au plus pour tout type de source
      source_url: z.string().trim().max(2000, { message: key("url_too_long") }),
      // RM-009: largeur et hauteur entières supérieures à 0, cadence supérieure à 0 et au plus 240, facultatives
      width: positiveInteger,
      height: positiveInteger,
      fps: z
        .string()
        .refine((v) => v === "" || (Number(v) > 0 && Number(v) <= 240), { message: key("fps_range") })
        .transform((v) => (v === "" ? null : Number(v))),
    })
    .superRefine(
      (values, ctx) => {
        const issue = (name: string) => ctx.addIssue({ code: "custom", path: ["source_url"], message: key(name) });
        if (values.source_url === "") {
          // RM-007: en création l'adresse est obligatoire ; en modification, vide conserve l'adresse, sauf si le type change
          if (currentSourceType === null) issue("url_required");
          else if (values.source_type !== currentSourceType) issue("url_required_on_type_change");
          return;
        }
        // RM-006: une source RTSP a une adresse rtsp:// ou rtsps:// avec un hôte et, s'il est présent, un port valide
        const problem = values.source_type === "RTSP" ? rtspProblem(values.source_url) : null;
        if (problem) issue(problem);
      },
      // also while other fields are wrong, so the address error shows with theirs
      { when: ({ issues }) => !issues.some((i) => i.path?.[0] === "source_url") },
    );
