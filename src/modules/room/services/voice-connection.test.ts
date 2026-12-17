import { afterEach, expect, test, vi } from "vitest";
import type { PublicSettings } from "@/shared/config/settings";
import { VoiceConnection, type VoiceView } from "./voice-connection";

const settings: PublicSettings = {
  turnstileSiteKey: null,
  maxParticipants: 20,
  roomTtlSeconds: 86400,
  reconnectGraceSeconds: 120,
  chatMaxLength: 2000,
  requestTimeoutMs: 15000,
  maxUploadBytes: 2_000_000_000,
  initialBufferSeconds: 60,
  segmentDurationSeconds: 6,
  uploadConcurrency: 4,
  uploadMaxRetries: 3,
  playbackReportIntervalSeconds: 5,
  maxVoiceRecoveryAttempts: 3,
  voiceRecoveryIntervalMs: 2000,
  activitySampleIntervalMs: 100,
  activityHoldDurationMs: 300,
  activityRmsThreshold: 0.02,
};

function voiceWithCapture(
  getUserMedia: () => Promise<MediaStream>,
  updates: VoiceView[],
) {
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  return new VoiceConnection({
    participantId: "183cac1d-78fe-4d42-9871-0ddb2332812c",
    settings,
    request: async () => [null, "UNAVAILABLE"],
    update: (view) => updates.push(view),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test.each([
  ["NotAllowedError", "denied"],
  ["NotFoundError", "missing"],
  ["NotReadableError", "in-use"],
  ["AbortError", "unavailable"],
])("classifies %s microphone failures as %s", async (name, issue) => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const updates: VoiceView[] = [];
  const voice = voiceWithCapture(async () => {
    throw new DOMException("fixture", name);
  }, updates);
  voice.capture();
  await vi.waitFor(() =>
    expect(updates).toContainEqual(
      expect.objectContaining({ capture: "unavailable", captureIssue: issue }),
    ),
  );
  expect(warn).toHaveBeenCalledWith("Microphone capture failed.", name);
  voice.dispose();
});

test("keeps unexpected capture failures sanitized and logs non-Error values", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const updates: VoiceView[] = [];
  const voice = voiceWithCapture(async () => {
    throw "private detail";
  }, updates);
  voice.capture();
  await vi.waitFor(() =>
    expect(updates).toContainEqual(
      expect.objectContaining({
        capture: "unavailable",
        captureIssue: "unavailable",
      }),
    ),
  );
  expect(error).toHaveBeenCalledWith(
    "Microphone capture failed with an unexpected value.",
  );
  voice.dispose();
});

test("reports a disconnected microphone track while keeping the view usable", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  let ended: (() => void) | undefined;
  const track = {
    readyState: "live",
    enabled: true,
    stop: vi.fn(),
    addEventListener: (_type: string, listener: () => void) => {
      ended = listener;
    },
  };
  const stream = {
    getAudioTracks: () => [track],
    getTracks: () => [track],
  } as unknown as MediaStream;
  const updates: VoiceView[] = [];
  const voice = voiceWithCapture(async () => stream, updates);
  voice.capture();
  await vi.waitFor(() =>
    expect(updates).toContainEqual(
      expect.objectContaining({ capture: "available", captureIssue: null }),
    ),
  );
  ended?.();
  expect(updates).toContainEqual(
    expect.objectContaining({
      capture: "unavailable",
      captureIssue: "disconnected",
    }),
  );
  expect(warn).toHaveBeenCalledWith("Microphone capture ended.");
  voice.dispose();
});
