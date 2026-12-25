import { expect, test } from "vitest";
import { bugReportSchema } from "./bug-reports";

const report = {
  id: crypto.randomUUID(),
  platform: "Android",
  browser: "Chrome",
  description: "  Playback froze.  ",
};

test("accepts bounded user text and optional diagnostic UUIDs", () => {
  expect(bugReportSchema.parse(report).description).toBe("Playback froze.");
  expect(
    bugReportSchema.parse({
      ...report,
      description: "x".repeat(2000),
      errorId: crypto.randomUUID(),
      roomId: crypto.randomUUID(),
    }),
  ).toBeTruthy();
  for (const fields of [
    { roomId: "invalid" },
    { errorId: "invalid" },
    { country: "US" },
    { token: "secret" },
  ]) {
    expect(bugReportSchema.safeParse({ ...report, ...fields }).success).toBe(
      false,
    );
  }
});

test("blocks empty, oversized and credential-like descriptions", () => {
  for (const description of [
    "  ",
    "x".repeat(2001),
    "Authorization: Basic Zm9vOmJhcg==",
    "Bearer example",
    "password = my-secret",
    "eyJhbGciOiJ9.eyJzdWIiOiJhIn0.sig",
    "https://example.invalid/a?X-Amz-Signature=value",
    "https://example.invalid/a?sig=value",
    "JWT_SECRET=example",
    "R2_ACCESS_KEY_ID=example",
    "R2_SECRET_ACCESS_KEY=example",
    "TURNSTILE_SECRET_KEY=example",
    "REALTIME_SFU_APP_SECRET=example",
    "REALTIME_TURN_KEY_SECRET=example",
    "CLOUDFLARE_API_TOKEN=example",
    '{"clientSecret":"example"}',
    "Cookie: session=abc",
    '{"access_token":"secret"}',
    "https://user:secret@example.invalid",
    "Basic Zm9vOmJhcg==",
    "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
    "github_pat_11ABCDEFG_abcdefghijklmnopqrstuvwxyz0123456789",
    "xoxb-1234567890-abcdefghijk",
    "sk_live_1234567890abcdefghij",
    "AIzaSyD-1234567890abcdefghijklmnopqrs",
    "ya29.a0AfH6SMBexample-token-value",
    "https://example.invalid/a?X-Goog-Credential=example&X-Goog-Signature=value",
    "credential=example",
    "private_key = example",
    "session_token: example",
  ]) {
    expect(bugReportSchema.safeParse({ ...report, description }).success).toBe(
      false,
    );
  }
});

test("accepts a full-length description without backtracking", () => {
  expect(
    bugReportSchema.safeParse({
      ...report,
      description: "a".repeat(2000),
    }).success,
  ).toBe(true);
  expect(
    bugReportSchema.safeParse({
      ...report,
      description: "😀".repeat(2000),
    }).success,
  ).toBe(true);
  expect(
    bugReportSchema.safeParse({
      ...report,
      description: "😀".repeat(2001),
    }).success,
  ).toBe(false);
});
