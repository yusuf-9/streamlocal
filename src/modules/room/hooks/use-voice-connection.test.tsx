// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, expect, test, vi } from "vitest";
import type { PublicSettings } from "@/shared/config/settings";
import type { RoomSnapshot, VoiceSession } from "@/shared/contracts/domain";
import type { RoomConnection } from "../services/room-connection";
import RoomStoreContext from "../contexts/store.context";
import { createRoomStore } from "../store/room.store";
import type { VoiceView } from "../services/voice-connection";
import { useVoiceConnection } from "./use-voice-connection";

const instances = vi.hoisted(
  () =>
    [] as Array<{
      settings: PublicSettings;
      request: RoomConnection["sendVoice"];
      update: (view: VoiceView) => void;
      synchronize: ReturnType<typeof vi.fn>;
      dispose: ReturnType<typeof vi.fn>;
      capture: ReturnType<typeof vi.fn>;
      toggleMute: ReturnType<typeof vi.fn>;
      retry: ReturnType<typeof vi.fn>;
      enableAudio: ReturnType<typeof vi.fn>;
    }>,
);

vi.mock("../services/voice-connection", () => ({
  VoiceConnection: class {
    synchronize = vi.fn();
    dispose = vi.fn();
    capture = vi.fn();
    toggleMute = vi.fn();
    retry = vi.fn();
    enableAudio = vi.fn();
    readonly dependencies: {
      settings: PublicSettings;
      request: RoomConnection["sendVoice"];
      update: (view: VoiceView) => void;
    };
    constructor(dependencies: {
      settings: PublicSettings;
      request: RoomConnection["sendVoice"];
      update: (view: VoiceView) => void;
    }) {
      this.dependencies = dependencies;
      instances.push(this);
    }
    get settings(): PublicSettings {
      return this.dependencies.settings;
    }
    get request(): RoomConnection["sendVoice"] {
      return this.dependencies.request;
    }
    get update(): (view: VoiceView) => void {
      return this.dependencies.update;
    }
  },
}));

const participantId = "183cac1d-78fe-4d42-9871-0ddb2332812c";
const remoteId = "2c309fe6-1d2a-4f0d-8a8a-8d8f6a5b4c3d";
const remoteSession: VoiceSession = {
  participantId: remoteId,
  status: "CONNECTED",
  micStatus: "UNMUTED",
  publicationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  updatedAt: 1,
};

const settings = {
  turnstileSiteKey: "site-key",
  maxParticipants: 20,
  roomTtlSeconds: 86_400,
  reconnectGraceSeconds: 120,
  chatMaxLength: 2_000,
  requestTimeoutMs: 15_000,
  maxUploadBytes: 2_000_000_000,
  initialBufferSeconds: 60,
  segmentDurationSeconds: 6,
  uploadConcurrency: 4,
  uploadMaxRetries: 3,
  playbackReportIntervalSeconds: 5,
  maxVoiceRecoveryAttempts: 3,
  voiceRecoveryIntervalMs: 2_000,
  activitySampleIntervalMs: 100,
  activityHoldDurationMs: 300,
  activityRmsThreshold: 0.02,
} satisfies PublicSettings;

const snapshot: RoomSnapshot = {
  room: {
    id: "9d6f7281-8ad3-4ecd-a2b5-8a01a73eab41",
    name: "Movie night",
    status: "ACTIVE",
    createdAt: 0,
    expiresAt: 86_400_000,
    hostParticipantId: participantId,
  },
  selfParticipantId: participantId,
  participants: [
    {
      id: participantId,
      displayName: "Ada",
      status: "CONNECTED",
      joinedAt: 0,
      disconnectedAt: null,
    },
    {
      id: remoteId,
      displayName: "Lin",
      status: "CONNECTED",
      joinedAt: 1,
      disconnectedAt: null,
    },
  ],
  messages: [],
  video: null,
  upload: null,
  playback: { status: "IDLE", positionSeconds: 0, updatedAt: 0 },
  participantPlaybacks: [],
  voiceSessions: [],
};

const sendVoice = async () => [null, "UNAVAILABLE"] as [null, "UNAVAILABLE"];

function voiceView(overrides: Partial<VoiceView> = {}): VoiceView {
  return {
    status: "CONNECTED",
    capture: "available",
    captureIssue: null,
    muted: false,
    audioBlocked: false,
    subscriptionUnavailable: false,
    published: true,
    receivers: new Map(),
    creatingSession: false,
    speaking: new Set<string>(),
    ...overrides,
  };
}

function Harness({
  id,
  connected,
  roomSettings = settings,
  request = sendVoice,
}: {
  id: string | null;
  connected: boolean;
  roomSettings?: PublicSettings;
  request?: RoomConnection["sendVoice"];
}) {
  const voice = useVoiceConnection(id, roomSettings, request, connected);
  return (
    <>
      <button type="button" onClick={voice.capture}>
        Enable mic
      </button>
      <button type="button" onClick={voice.toggleMute}>
        Mute
      </button>
      <button type="button" onClick={voice.retry}>
        Retry voice
      </button>
      <button type="button" onClick={voice.enableAudio}>
        Enable audio
      </button>
    </>
  );
}

afterEach(() => {
  cleanup();
  instances.length = 0;
  vi.restoreAllMocks();
});

test("synchronizes publication snapshots from the room store without remounting", () => {
  const store = createRoomStore();
  store.getState().applySnapshot(snapshot);
  const { rerender } = render(
    <RoomStoreContext.Provider value={store}>
      <Harness id={participantId} connected />
    </RoomStoreContext.Provider>,
  );

  expect(instances).toHaveLength(1);
  expect(instances[0]?.synchronize).toHaveBeenCalledWith(true, []);

  act(() => {
    store.getState().applyVoice(remoteSession);
  });
  expect(instances).toHaveLength(1);
  expect(instances[0]?.synchronize).toHaveBeenCalledWith(true, [remoteSession]);

  act(() => {
    store.getState().applySnapshot({
      ...snapshot,
      voiceSessions: [remoteSession],
    });
  });
  expect(instances).toHaveLength(1);
  expect(instances[0]?.synchronize).toHaveBeenCalledWith(true, [remoteSession]);

  rerender(
    <RoomStoreContext.Provider value={store}>
      <Harness id={participantId} connected={false} />
    </RoomStoreContext.Provider>,
  );
  expect(instances).toHaveLength(1);
  expect(instances[0]?.dispose).not.toHaveBeenCalled();
  expect(instances[0]?.synchronize).toHaveBeenCalledWith(false, [
    remoteSession,
  ]);
});

test("keeps the same voice connection when request and settings identities change", async () => {
  const store = createRoomStore();
  store.getState().applySnapshot(snapshot);
  const firstRequest = vi.fn(sendVoice);
  const nextRequest = vi.fn(sendVoice);
  const nextSettings = { ...settings, maxVoiceRecoveryAttempts: 5 };
  const { rerender } = render(
    <RoomStoreContext.Provider value={store}>
      <Harness
        id={participantId}
        connected
        request={firstRequest}
        roomSettings={settings}
      />
    </RoomStoreContext.Provider>,
  );

  rerender(
    <RoomStoreContext.Provider value={store}>
      <Harness
        id={participantId}
        connected
        request={nextRequest}
        roomSettings={nextSettings}
      />
    </RoomStoreContext.Provider>,
  );

  expect(instances).toHaveLength(1);
  expect(instances[0]?.dispose).not.toHaveBeenCalled();
  expect(instances[0]?.settings.maxVoiceRecoveryAttempts).toBe(5);
  await instances[0]?.request({
    type: "voice.publisher.session.create",
    payload: {},
  });
  expect(firstRequest).not.toHaveBeenCalled();
  expect(nextRequest).toHaveBeenCalledWith({
    type: "voice.publisher.session.create",
    payload: {},
  });
});

test("forwards thin voice handlers to the current connection", () => {
  const store = createRoomStore();
  store.getState().applySnapshot(snapshot);
  const { getByRole } = render(
    <RoomStoreContext.Provider value={store}>
      <Harness id={participantId} connected />
    </RoomStoreContext.Provider>,
  );

  fireEvent.click(getByRole("button", { name: "Enable mic" }));
  fireEvent.click(getByRole("button", { name: "Mute" }));
  fireEvent.click(getByRole("button", { name: "Retry voice" }));
  fireEvent.click(getByRole("button", { name: "Enable audio" }));
  expect(instances[0]?.capture).toHaveBeenCalledOnce();
  expect(instances[0]?.toggleMute).toHaveBeenCalledOnce();
  expect(instances[0]?.retry).toHaveBeenCalledOnce();
  expect(instances[0]?.enableAudio).toHaveBeenCalledOnce();
});

test("disposes the voice connection when the admitted room view ends", () => {
  const store = createRoomStore();
  store.getState().applySnapshot(snapshot);
  const { rerender, unmount } = render(
    <RoomStoreContext.Provider value={store}>
      <Harness id={participantId} connected />
    </RoomStoreContext.Provider>,
  );

  rerender(
    <RoomStoreContext.Provider value={store}>
      <Harness id={null} connected={false} />
    </RoomStoreContext.Provider>,
  );
  expect(instances[0]?.dispose).toHaveBeenCalledOnce();

  unmount();
});

test("disposes the voice connection when the admitted view unmounts", () => {
  const store = createRoomStore();
  store.getState().applySnapshot(snapshot);
  const { unmount } = render(
    <RoomStoreContext.Provider value={store}>
      <Harness id={participantId} connected />
    </RoomStoreContext.Provider>,
  );

  unmount();
  expect(instances[0]?.dispose).toHaveBeenCalledOnce();
});

test("toasts voice failure and microphone unavailability from view transitions", () => {
  const error = vi.spyOn(toast, "error").mockImplementation(() => "toast");
  const store = createRoomStore();
  store.getState().applySnapshot(snapshot);
  render(
    <RoomStoreContext.Provider value={store}>
      <Harness id={participantId} connected />
    </RoomStoreContext.Provider>,
  );

  act(() => {
    instances[0]?.update(
      voiceView({ status: "CONNECTING", capture: "pending" }),
    );
  });
  expect(error).not.toHaveBeenCalled();

  act(() => {
    instances[0]?.update(voiceView({ status: "FAILED", capture: "pending" }));
  });
  expect(error).toHaveBeenCalledWith(
    "Voice connection failed. Retry voice or continue listening.",
  );
  error.mockClear();
  act(() => {
    instances[0]?.update(
      voiceView({ status: "FAILED", capture: "pending", muted: true }),
    );
  });
  expect(error).not.toHaveBeenCalled();

  act(() => {
    instances[0]?.update(
      voiceView({
        status: "CONNECTED",
        capture: "unavailable",
        captureIssue: "denied",
        published: false,
      }),
    );
  });
  expect(error).toHaveBeenCalledWith(
    "Microphone permission denied. You can still listen.",
  );
  error.mockClear();
  act(() => {
    instances[0]?.update(
      voiceView({
        status: "CONNECTED",
        capture: "unavailable",
        captureIssue: "denied",
        published: false,
        audioBlocked: true,
      }),
    );
  });
  expect(error).not.toHaveBeenCalled();
});

test("toasts when the first emitted view is already failed or unlistenable", () => {
  const error = vi.spyOn(toast, "error").mockImplementation(() => "toast");
  const store = createRoomStore();
  store.getState().applySnapshot(snapshot);
  render(
    <RoomStoreContext.Provider value={store}>
      <Harness id={participantId} connected />
    </RoomStoreContext.Provider>,
  );

  act(() => {
    instances[0]?.update(
      voiceView({
        status: "FAILED",
        capture: "unavailable",
        captureIssue: "denied",
        published: false,
      }),
    );
  });
  expect(error).toHaveBeenCalledWith(
    "Voice connection failed. Retry voice or continue listening.",
  );
  expect(error).toHaveBeenCalledWith(
    "Microphone permission denied. You can still listen.",
  );
});
