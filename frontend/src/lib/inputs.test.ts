import { test } from "node:test";
import assert from "node:assert/strict";
import { sanitize, fieldAttrs, guard, formatPhone, formatAmount, fileError } from "./inputs.ts";

test("npi keeps digits only, 10 at most, pasted spaces removed", () => {
  assert.equal(sanitize.npi("12 34a56-7890123"), "1234567890");
});
test("ifu keeps 13 digits", () => { assert.equal(sanitize.ifu("3 2024 0000 1234 9"), "3202400001234"); });
test("phone keeps 10 digits and formats in pairs", () => {
  assert.equal(sanitize.phone("+229 01 97 12 34 56"), "2290197123"); // the user types the national number; the country code is a separate select
  assert.equal(sanitize.phone("0197123456"), "0197123456");
  assert.equal(formatPhone("0197123456"), "01 97 12 34 56");
});
test("amount keeps an integer and formats in FCFA", () => {
  assert.equal(sanitize.amount("12 500,00"), "1250000");
  assert.equal(sanitize.amount("12500"), "12500");
  assert.equal(formatAmount("12500"), new Intl.NumberFormat("fr-FR", { style: "currency", currency: "XOF", maximumFractionDigits: 0 }).format(12500));
});
test("email is trimmed and lowercased", () => { assert.equal(sanitize.email("  Aicha.K@Example.BJ "), "aicha.k@example.bj"); });
test("person name keeps letters, accents, space, apostrophe, hyphen and collapses spaces", () => {
  assert.equal(sanitize.personName("Aïcha  N'Diaye-Kouassi 2"), "Aïcha N'Diaye-Kouassi ");
});
test("rccm is upper-cased and limited to its alphabet", () => { assert.equal(sanitize.rccm("rb/cot/24 a 12345!"), "RB/COT/24 A 12345"); });
test("date parts keep their digit count", () => {
  assert.equal(sanitize.day("311"), "31"); assert.equal(sanitize.month("12x"), "12"); assert.equal(sanitize.year("20266"), "2026");
});
test("field attrs carry the soft keyboard and the pattern, never a maxLength that would cut a paste", () => {
  assert.equal(fieldAttrs.npi.inputMode, "numeric"); assert.equal("maxLength" in fieldAttrs.npi, false); assert.equal(fieldAttrs.npi.pattern, "[0-9]{10}");
  assert.equal(fieldAttrs.email.autoComplete, "email"); assert.equal(fieldAttrs.phone.inputMode, "tel");
});
test("file check refuses the wrong type and size", () => {
  assert.equal(fileError({ type: "application/pdf", size: 1024 }), null);
  assert.equal(fileError({ type: "application/zip", size: 1024 }), "errors.file.type");
  assert.equal(fileError({ type: "image/png", size: 6 * 1024 * 1024 }), "errors.file.size");
});

test("guard blocks a forbidden keystroke before it lands and lets the others through", () => {
  const ev = (data: string | null) => { let prevented = false; return { data, preventDefault: () => { prevented = true; }, get prevented() { return prevented; } }; };
  const a = ev("a"); guard.npi(a); assert.equal(a.prevented, true);
  const seven = ev("7"); guard.npi(seven); assert.equal(seven.prevented, false);
  const del = ev(null); guard.npi(del); assert.equal(del.prevented, false); // deletions carry no data
  const apostrophe = ev("'"); guard.personName(apostrophe); assert.equal(apostrophe.prevented, false);
  const digit = ev("4"); guard.personName(digit); assert.equal(digit.prevented, true);
  const pasted = ev(" 98 76 54 32 10 "); guard.npi(pasted); assert.equal(pasted.prevented, false); // multi-character insertions are sanitised, not blocked
  const emoji = ev("\u{1F600}"); guard.npi(emoji); assert.equal(emoji.prevented, true); // one code point, two UTF-16 units
  const react = { nativeEvent: { data: "!" }, preventDefault() { (this as { p?: boolean }).p = true; } }; guard.rccm(react); assert.equal((react as { p?: boolean }).p, true);
});

// Project types of Smart Vision (docs/architecture/ui.md, ECR-004 and section 7).
const blocked = (check: (e: { data: string; preventDefault: () => void }) => void, data: string) => {
  let prevented = false;
  check({ data, preventDefault: () => { prevented = true; } });
  return prevented;
};
test("camera code keeps unaccented letters, digits, hyphen and underscore, 40 at most", () => {
  assert.equal(sanitize.cameraCode("Parking nord-01_é!"), "Parkingnord-01_");
  assert.equal(sanitize.cameraCode("A".repeat(45)).length, 40);
  assert.equal(blocked(guard.cameraCode, " "), true); assert.equal(blocked(guard.cameraCode, "_"), false);
  assert.equal(fieldAttrs.cameraCode.autoCapitalize, "off");
});
test("source url is trimmed and keeps the spaces inside a path", () => {
  assert.equal(sanitize.sourceUrl("  rtsp://cam.test.invalid/flux 1 \n"), "rtsp://cam.test.invalid/flux 1");
  assert.equal(fieldAttrs.sourceUrl.inputMode, "url"); assert.equal(fieldAttrs.sourceUrl.spellCheck, false);
});
test("integer keeps 5 digits", () => {
  assert.equal(sanitize.integer("1 920px"), "1920"); assert.equal(sanitize.integer("123456"), "12345");
  assert.equal(fieldAttrs.integer.inputMode, "numeric");
});
test("decimal keeps digits and one separator, comma turned into a point, 6 at most", () => {
  assert.equal(sanitize.decimal("12,5"), "12.5"); assert.equal(sanitize.decimal("1.2.3"), "1.23");
  assert.equal(sanitize.decimal("29.97 fps"), "29.97"); assert.equal(sanitize.decimal("1234567"), "123456");
  assert.equal(blocked(guard.decimal, "e"), true); assert.equal(blocked(guard.decimal, ","), false);
  assert.equal(fieldAttrs.decimal.inputMode, "decimal");
});
