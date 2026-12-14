import { expect, test } from "vitest";
import {
  countCodePoints,
  hasChatContent,
  isChatBodyValid,
  isWellFormedText,
} from "./body";

test("counts Unicode code points rather than UTF-16 units", () => {
  expect(countCodePoints("🙂")).toBe(1);
  expect(countCodePoints("a🙂b")).toBe(3);
  expect(countCodePoints("e\u0301")).toBe(2);
});

test("rejects unpaired surrogates while allowing valid surrogate pairs", () => {
  expect(isWellFormedText("🙂")).toBe(true);
  expect(isWellFormedText("broken \ud800 text")).toBe(false);
  expect(isWellFormedText("broken \udfff text")).toBe(false);
});

test("treats whitespace-only bodies as empty without trimming content", () => {
  expect(hasChatContent("hello")).toBe(true);
  expect(hasChatContent("  hello  ")).toBe(true);
  expect(hasChatContent(" \n\t ")).toBe(false);
  expect(isChatBodyValid("  hello  ", 9)).toBe(true);
});

test("enforces the configured code-point boundary", () => {
  expect(isChatBodyValid("🙂".repeat(2_000), 2_000)).toBe(true);
  expect(isChatBodyValid("🙂".repeat(2_001), 2_000)).toBe(false);
  expect(isChatBodyValid("hello", 0)).toBe(false);
});

test("preserves multiline content", () => {
  expect(isChatBodyValid("first line\nsecond line", 2_000)).toBe(true);
});
