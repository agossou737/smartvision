// Input helpers of the camera form (docs/architecture/ui.md, ECR-004).
// Spread `fieldAttrs.<type>` on a shadcn Input, block forbidden keystrokes with `guard.<type>` on
// beforeinput, and pass the value through `sanitize.<type>` on every change (covers pasting and the
// length), so the field can only hold what the data type allows.
// No `maxLength` on sanitised types: the browser applies it to a paste before any handler runs;
// `sanitize` bounds the length instead.

export type FieldAttrs = {
  inputMode?: "text" | "numeric" | "url" | "decimal";
  pattern?: string;
  autoComplete?: string;
  spellCheck?: boolean;
  autoCapitalize?: "off";
};

const digits = (value: string, max: number) => value.replace(/\D+/g, "").slice(0, max);

export const sanitize = {
  cameraCode: (v: string) => v.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40),
  // applied on blur, not on change: trimming while typing would eat the space before the next word of a file path
  sourceUrl: (v: string) => v.trim(),
  integer: (v: string) => digits(v, 5),
  decimal: (v: string) => {
    const [whole, ...fraction] = v.replace(/,/g, ".").replace(/[^\d.]/g, "").split(".");
    return (fraction.length ? `${whole}.${fraction.join("")}` : whole).slice(0, 6);
  },
};

export const fieldAttrs: Record<keyof typeof sanitize, FieldAttrs> = {
  cameraCode: { inputMode: "text", autoComplete: "off", autoCapitalize: "off", spellCheck: false },
  sourceUrl: { inputMode: "url", autoComplete: "off", autoCapitalize: "off", spellCheck: false },
  integer: { inputMode: "numeric", pattern: "[0-9]*", autoComplete: "off" },
  decimal: { inputMode: "decimal", autoComplete: "off" },
};

// Blocks a single forbidden keystroke before it lands. A multi-character insertion (paste,
// autocomplete, IME commit) is let through and cleaned by `sanitize` on change. Deletions carry no `data`.
type BeforeInput = { data?: string | null; nativeEvent?: { data?: string | null }; preventDefault: () => void };
const blockChars = (forbidden: RegExp) => (e: BeforeInput) => {
  const data = e.nativeEvent?.data ?? e.data;
  if (data != null && [...data].length === 1 && forbidden.test(data)) e.preventDefault();
};
export const guard = {
  cameraCode: blockChars(/[^A-Za-z0-9_-]/), integer: blockChars(/\D/), decimal: blockChars(/[^\d.,]/),
};
