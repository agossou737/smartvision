import { test } from "node:test";
import assert from "node:assert/strict";
import { sanitize, fieldAttrs, guard } from "./inputs.ts";

test("guard blocks a forbidden keystroke before it lands and lets the others through", () => {
  const ev = (data: string | null) => { let prevented = false; return { data, preventDefault: () => { prevented = true; }, get prevented() { return prevented; } }; };
  const a = ev("a"); guard.integer(a); assert.equal(a.prevented, true);
  const seven = ev("7"); guard.integer(seven); assert.equal(seven.prevented, false);
  const del = ev(null); guard.integer(del); assert.equal(del.prevented, false); // deletions carry no data
  const pasted = ev(" 19 20 "); guard.integer(pasted); assert.equal(pasted.prevented, false); // multi-character insertions are sanitised, not blocked
  const emoji = ev("\u{1F600}"); guard.integer(emoji); assert.equal(emoji.prevented, true); // one code point, two UTF-16 units
  const react = { nativeEvent: { data: "!" }, preventDefault() { (this as { p?: boolean }).p = true; } }; guard.cameraCode(react); assert.equal((react as { p?: boolean }).p, true);
});
test("field attrs never carry a maxLength that would cut a paste", () => {
  for (const attrs of Object.values(fieldAttrs)) assert.equal("maxLength" in attrs, false);
});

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
