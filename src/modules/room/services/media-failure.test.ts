import { expect, test } from "vitest";
import {
  mediaResponseDetail,
  mediaFailure,
  mediaDiagnostic,
  MediaFailure,
  hlsFailure,
} from "./media-failure";
test("distinguishes browser errors without reflecting private text", () => {
  expect(
    mediaFailure(new DOMException("secret", "NotSupportedError"), "Fallback"),
  ).toContain("support");
  for (const reason of [new Error("secret"), "secret", null])
    expect(mediaFailure(reason, "Fallback")).toBe("Fallback");
  expect(
    mediaFailure(new MediaFailure("Select supported tracks."), "Fallback"),
  ).toBe("Select supported tracks.");
});
test("distinguishes the failing media request and HTTP status", () => {
  expect(hlsFailure("manifestLoadError", 403)).toContain("playlist");
  expect(hlsFailure("fragLoadError", 503)).toContain("segment");
  expect(hlsFailure("fragLoadError", 503)).toContain("503");
  expect(hlsFailure("secret", 0)).not.toContain("secret");
});

test("retains a media signing explanation and rejects arbitrary response text", () => {
  const message = "The media access link could not be created.";
  const response = JSON.stringify({ code: "UNAVAILABLE", message });
  expect(mediaResponseDetail(response)).toBe(message);
  expect(mediaResponseDetail(new TextEncoder().encode(response).buffer)).toBe(
    message,
  );
  for (const body of [
    "private",
    JSON.stringify({ code: "UNAVAILABLE", message: "private" }),
    null,
    "x".repeat(3000),
  ])
    expect(mediaResponseDetail(body)).toBeUndefined();
});

test("wrapped media permission denials expose only the exception name to the classifier", () => {
  const cause = new DOMException("private", "SecurityError");
  expect(mediaDiagnostic(new MediaFailure("Cannot load.", { cause }))).toEqual({
    name: "SecurityError",
  });
});

test("application media failures without a browser cause have no diagnostic", () => {
  expect(
    mediaDiagnostic(new MediaFailure("Select supported tracks.")),
  ).toBeUndefined();
  expect(
    mediaDiagnostic(
      new MediaFailure("Private detail.", { cause: new Error("x") }),
    ),
  ).toBeUndefined();
  const browser = new DOMException("private", "NotSupportedError");
  expect(mediaDiagnostic(browser)).toBe(browser);
});
