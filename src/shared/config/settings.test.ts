import { expect, test } from "vitest";
import {
  assertSettingsAgreement,
  parseSettings,
  publicSettings,
} from "./settings";

test("uses the confirmed defaults and projects public values explicitly", () => {
  const settings = parseSettings({ JWT_SECRET: "only-on-the-server" });
  expect(settings).toMatchObject({
    maxParticipants: 20,
    maxUploadBytes: 2_000_000_000,
    roomTtlSeconds: 86400,
    reconnectGraceSeconds: 120,
    chatMaxLength: 2000,
    requestTimeoutMs: 15000,
    signedUploadUrlTtlSeconds: 300,
    signedMediaUrlTtlSeconds: 90,
    turnTtlSeconds: 86400,
    uploadConcurrency: 4,
    initialBufferSeconds: 60,
  });
  expect(publicSettings(settings)).not.toHaveProperty("turnTtlSeconds");
  expect(publicSettings(settings)).not.toHaveProperty("JWT_SECRET");
});

test("parses overrides and rejects invalid or inconsistent settings generically", () => {
  expect(
    parseSettings({
      ROOM_MAX_PARTICIPANTS: "12",
      VOICE_ACTIVITY_RMS_THRESHOLD: "0.05",
    }),
  ).toMatchObject({ maxParticipants: 12, activityRmsThreshold: 0.05 });
  for (const vars of [
    { ROOM_TTL_SECONDS: "0" },
    { WS_REQUEST_TIMEOUT_MS: "" },
    { VIDEO_UPLOAD_CONCURRENCY: "1.5" },
    { VOICE_ACTIVITY_RMS_THRESHOLD: "2" },
    { ROOM_TTL_SECONDS: "80", PARTICIPANT_RECONNECT_GRACE_SECONDS: "81" },
    { VIDEO_MAX_FILE_SIZE_BYTES: "NaN" },
  ])
    expect(() => parseSettings(vars)).toThrow("Invalid deployment settings");
});

test("rejects drift between the Worker and compiled public settings", () => {
  const compiled = publicSettings(
    parseSettings({ ROOM_MAX_PARTICIPANTS: "12" }),
  );
  expect(() =>
    assertSettingsAgreement(
      parseSettings({
        ROOM_MAX_PARTICIPANTS: "12",
        R2_MEDIA_URL_TTL_SECONDS: "60",
      }),
      compiled,
    ),
  ).not.toThrow();
  expect(() =>
    assertSettingsAgreement(
      parseSettings({ ROOM_MAX_PARTICIPANTS: "13" }),
      compiled,
    ),
  ).toThrow("Public deployment settings disagree");
});
