import { expect, test } from "vitest";
import { foldDisplayName } from "./case-folding";

test.each([
  ["Straße", "STRASSE"],
  ["Éva", "E\u0301VA"],
  ["ΟΣ", "ος"],
  ["Ꮳ", "ꮳ"],
])(
  "matches %s and %s using full canonical Unicode caseless matching",
  (first, second) => {
    expect(foldDisplayName(first)).toBe(foldDisplayName(second));
  },
);

test("uses the default Unicode fold rather than Turkic locale rules", () => {
  expect(foldDisplayName("I")).toBe(foldDisplayName("i"));
  expect(foldDisplayName("I")).not.toBe(foldDisplayName("ı"));
  expect(foldDisplayName("İ")).not.toBe(foldDisplayName("i"));
});
