import { expect, test } from "vitest";
import { splitChatText } from "./links";

test("leaves plain and multiline text untouched", () => {
  const body = "Hello\nthere, friend.";
  expect(splitChatText(body)).toEqual([{ type: "text", text: body }]);
});

test("recognises absolute HTTP and HTTPS links and preserves surrounding text", () => {
  expect(
    splitChatText("Watch https://example.com/video?q=1 now, not http://evil."),
  ).toEqual([
    { type: "text", text: "Watch " },
    {
      type: "link",
      href: "https://example.com/video?q=1",
      text: "https://example.com/video?q=1",
    },
    { type: "text", text: " now, not " },
    { type: "link", href: "http://evil/", text: "http://evil" },
    { type: "text", text: "." },
  ]);
});

test("excludes sentence punctuation from rendered links", () => {
  expect(
    splitChatText("See (https://example.com/a), then https://example.com/b!"),
  ).toEqual([
    { type: "text", text: "See (" },
    {
      type: "link",
      href: "https://example.com/a",
      text: "https://example.com/a",
    },
    { type: "text", text: "), then " },
    {
      type: "link",
      href: "https://example.com/b",
      text: "https://example.com/b",
    },
    { type: "text", text: "!" },
  ]);
});

test("keeps balanced brackets inside links", () => {
  expect(splitChatText("https://example.com/wiki/Foo_(bar)")).toEqual([
    {
      type: "link",
      href: "https://example.com/wiki/Foo_(bar)",
      text: "https://example.com/wiki/Foo_(bar)",
    },
  ]);
});

test("does not linkify unsupported schemes or malformed candidates", () => {
  for (const body of [
    "javascript:alert(1)",
    "ftp://example.com/file",
    "https://",
    "http://",
    "visit https://",
  ])
    expect(splitChatText(body)).toEqual([{ type: "text", text: body }]);
});
