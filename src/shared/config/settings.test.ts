import { expect, test } from "vitest";
import { experimental_readRawConfig } from "wrangler";
import { parseSettings, publicSettings } from "./settings";

const { rawConfig } = experimental_readRawConfig({ config: "wrangler.jsonc" });
const block = rawConfig.vars?.APP_SETTINGS;
const vars = typeof block === "object" ? block : {};

test("validates the Wrangler defaults and projects public values explicitly", () => {
  const settings = parseSettings({ ...vars, JWT_SECRET: "only-on-the-server" });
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

test("validates overrides and rejects missing, invalid or inconsistent settings", () => {
  expect(
    parseSettings({
      ...vars,
      ROOM_MAX_PARTICIPANTS: "12",
      VOICE_ACTIVITY_RMS_THRESHOLD: "0.05",
    }),
  ).toMatchObject({ maxParticipants: 12, activityRmsThreshold: 0.05 });
  for (const overrides of [
    { ROOM_MAX_PARTICIPANTS: undefined },
    { ROOM_TTL_SECONDS: "0" },
    { WS_REQUEST_TIMEOUT_MS: "" },
    { VIDEO_UPLOAD_CONCURRENCY: "1.5" },
    { VOICE_ACTIVITY_RMS_THRESHOLD: "2" },
    { ROOM_TTL_SECONDS: "80", PARTICIPANT_RECONNECT_GRACE_SECONDS: "81" },
    { VIDEO_MAX_FILE_SIZE_BYTES: "NaN" },
  ])
    expect(() => parseSettings({ ...vars, ...overrides })).toThrow(
      "Invalid deployment settings",
    );
});
