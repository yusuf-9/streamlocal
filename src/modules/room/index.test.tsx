// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import DependencyProvider from "@/app/contexts/dependency.provider";
import type { AppDependencies } from "@/app/contexts/dependency.context";
import {
  createRoomIdentity,
  type RoomStorage,
} from "@/common/services/identity";
import type { PublicSettings } from "@/shared/config/settings";
import type { AdmissionResponse } from "@/shared/contracts/http";
import ThemeProvider from "@/modules/theme/ThemeProvider";
import RoomPage from "./index";
import { useRoomConnection } from "./hooks/use-room-connection";

vi.mock("./hooks/use-room-connection", () => ({
  useRoomConnection: vi.fn(),
}));

vi.mock("./hooks/use-voice-connection", () => ({
  useVoiceConnection: vi.fn(() => ({
    view: null,
    capture: vi.fn(),
    toggleMute: vi.fn(),
  })),
}));

const roomId = "9d6f7281-8ad3-4ecd-a2b5-8a01a73eab41";
const participantId = "183cac1d-78fe-4d42-9871-0ddb2332812c";
const admission: AdmissionResponse = {
  roomId,
  participantId,
  token: "fixture.payload.signature",
  createdAt: 0,
  expiresAt: 10_000,
  isHost: true,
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

function fixtureStorage(): RoomStorage & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
  };
}

function connectionState(
  state: ReturnType<typeof useRoomConnection>["state"] = "connecting",
) {
  return {
    state,
    pending: false,
    reason: null,
    request: vi.fn(async () => undefined),
    sendPlayback: vi.fn(),
    sendUpload: vi.fn(
      async () => [null, "UNAVAILABLE"] as [null, "UNAVAILABLE"],
    ),
    sendVoice: vi.fn(
      async () => [null, "UNAVAILABLE"] as [null, "UNAVAILABLE"],
    ),
    sendChat: vi.fn(),
    copyInvitation: vi.fn(async () => undefined),
  } satisfies ReturnType<typeof useRoomConnection>;
}

type MembershipResult = Awaited<
  ReturnType<AppDependencies["roomsApi"]["verifyMembership"]>
>;
type InvitationResult = Awaited<
  ReturnType<AppDependencies["roomsApi"]["invitation"]>
>;
const acceptedMembership: MembershipResult = [{ roomId, participantId }, null];

function setup({
  stored = true,
  membership = Promise.resolve(acceptedMembership),
  connection = "connecting",
  invitation = Promise.resolve([null, "UNAVAILABLE"]),
}: {
  stored?: boolean;
  membership?: ReturnType<AppDependencies["roomsApi"]["verifyMembership"]>;
  connection?: ReturnType<typeof useRoomConnection>["state"];
  invitation?: ReturnType<AppDependencies["roomsApi"]["invitation"]>;
} = {}) {
  vi.mocked(useRoomConnection).mockReturnValue(connectionState(connection));
  const storage = fixtureStorage();
  const identity = createRoomIdentity(storage, () => 100);
  if (stored) identity.admitted(admission);
  const verifyMembership = vi.fn<
    AppDependencies["roomsApi"]["verifyMembership"]
  >(() => membership);
  const roomsApi = {
    invitation: vi.fn<AppDependencies["roomsApi"]["invitation"]>(
      () => invitation,
    ),
    verifyMembership,
  } as unknown as AppDependencies["roomsApi"];
  const dependencies: AppDependencies = {
    submitBugReport: async () => "saved",
    roomsApi,
    identity,
    turnstile: { challenge: vi.fn() },
    browser: {
      origin: "https://app.invalid",
      clock: () => 100,
      randomId: () => crypto.randomUUID(),
      later: () => () => undefined,
      createSocket: () => {
        throw new Error("The connection hook is mocked.");
      },
      copyText: async () => undefined,
    },
  };
  render(
    <ThemeProvider>
      <DependencyProvider value={dependencies}>
        <MemoryRouter initialEntries={[`/room/${roomId}`]}>
          <Routes>
            <Route
              path="/room/:roomId"
              element={<RoomPage settings={settings} />}
            />
          </Routes>
        </MemoryRouter>
      </DependencyProvider>
    </ThemeProvider>,
  );
  return { storage, identity, verifyMembership };
}

beforeEach(() => {
  vi.mocked(useRoomConnection).mockReturnValue(connectionState());
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

test("shows a spinner while room information is fetched before the join form", async () => {
  let resolveInvitation: (result: InvitationResult) => void = () => {};
  const invitation = new Promise<InvitationResult>((resolve) => {
    resolveInvitation = resolve;
  });
  const { verifyMembership } = setup({ stored: false, invitation });

  expect(screen.getByRole("status").textContent).toBe("Loading room…");
  expect(document.querySelector(".media-spinner")).toBeTruthy();
  expect(
    screen.queryByRole("heading", { name: "Join a watch room" }),
  ).toBeNull();
  expect(screen.queryByRole("button", { name: "Join room" })).toBeNull();
  expect(screen.queryByText("Room unavailable")).toBeNull();

  resolveInvitation([{ name: "Movie night" }, null]);

  expect(
    await screen.findByRole("heading", { name: "Movie night" }),
  ).toBeTruthy();
  expect(screen.getByRole("button", { name: "Join room" })).toBeTruthy();
  expect(screen.queryByRole("status")).toBeNull();
  expect(verifyMembership).not.toHaveBeenCalled();
});

test("shows the unavailable state after loading instead of the join form", async () => {
  let resolveInvitation: (result: InvitationResult) => void = () => {};
  const invitation = new Promise<InvitationResult>((resolve) => {
    resolveInvitation = resolve;
  });
  setup({ stored: false, invitation });

  expect(screen.getByRole("status").textContent).toBe("Loading room…");
  expect(screen.queryByRole("button", { name: "Join room" })).toBeNull();

  resolveInvitation([null, "ROOM_UNAVAILABLE"]);

  expect(
    await screen.findByRole("heading", { name: "Room unavailable" }),
  ).toBeTruthy();
  expect(
    screen.queryByRole("heading", { name: "Join a watch room" }),
  ).toBeNull();
  expect(screen.queryByRole("button", { name: "Join room" })).toBeNull();
});

test("settles to the join form when room information cannot be fetched", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    setup({
      stored: false,
      invitation: Promise.reject(new Error("offline")),
    });

    expect(screen.getByRole("status").textContent).toBe("Loading room…");
    expect(
      await screen.findByRole("heading", { name: "Join a watch room" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Join room" })).toBeTruthy();
    expect(warn).toHaveBeenCalledWith("Room title unavailable.");
  } finally {
    warn.mockRestore();
  }
});

test("revalidates a stored admission and reconnects automatically", async () => {
  const { storage, identity, verifyMembership } = setup();

  expect(screen.getByRole("status").textContent).toBe(
    "Reconnecting to the room…",
  );
  expect(verifyMembership).toHaveBeenCalledWith(
    roomId,
    admission.token,
    expect.any(AbortSignal),
  );
  expect(
    await screen.findByRole("heading", { name: "Watch room" }),
  ).toBeTruthy();
  expect(identity.read(roomId)).toEqual(admission);
  expect(storage.values.has(`streamlocal.room.${roomId}`)).toBe(true);
});

test.each(["FORBIDDEN", "UNAUTHORIZED", "INVALID_INPUT"] as const)(
  "clears a stored admission and shows the join fallback on %s",
  async (code) => {
    const rejected: MembershipResult = [null, code];
    const { storage, identity } = setup({
      membership: Promise.resolve(rejected),
    });

    expect(
      await screen.findByRole("heading", { name: "Join a watch room" }),
    ).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe(
      "Your previous room session could not be restored. Join again to continue.",
    );
    expect(identity.read(roomId)).toBeNull();
    expect(storage.values.size).toBe(0);
  },
);

test("treats a mismatched membership response as a rejected session", async () => {
  const mismatched: MembershipResult = [
    { roomId, participantId: crypto.randomUUID() },
    null,
  ];
  const { storage, identity } = setup({
    membership: Promise.resolve(mismatched),
  });

  expect(
    await screen.findByRole("heading", { name: "Join a watch room" }),
  ).toBeTruthy();
  expect(identity.read(roomId)).toBeNull();
  expect(storage.values.size).toBe(0);
});

test("shows the unavailable state when the room is gone", async () => {
  const unavailable: MembershipResult = [null, "ROOM_UNAVAILABLE"];
  const { storage, identity } = setup({
    membership: Promise.resolve(unavailable),
  });

  expect(
    await screen.findByRole("heading", { name: "Room unavailable" }),
  ).toBeTruthy();
  expect(
    screen.getByText("The room could not be found or has already closed."),
  ).toBeTruthy();
  expect(
    screen.queryByRole("heading", { name: "Join a watch room" }),
  ).toBeNull();
  expect(identity.read(roomId)).toBeNull();
  expect(storage.values.size).toBe(0);
});

test("keeps the stored admission on a transient preflight failure and uses socket recovery", async () => {
  const transient: MembershipResult = [null, "UNAVAILABLE"];
  const { storage, identity } = setup({
    membership: Promise.resolve(transient),
  });

  expect(
    await screen.findByRole("heading", { name: "Watch room" }),
  ).toBeTruthy();
  expect(identity.read(roomId)).toEqual(admission);
  expect(storage.values.has(`streamlocal.room.${roomId}`)).toBe(true);
});

test("keeps the stored admission when preflight throws unexpectedly", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const { identity } = setup({
      membership: Promise.reject(new Error("offline")),
    });

    expect(
      await screen.findByRole("heading", { name: "Watch room" }),
    ).toBeTruthy();
    expect(identity.read(roomId)).toEqual(admission);
    expect(warn).toHaveBeenCalledWith("Room session could not be revalidated.");
  } finally {
    warn.mockRestore();
  }
});

test("clears the stored admission when an established connection becomes unavailable", async () => {
  const { storage, identity } = setup({ connection: "unavailable" });

  expect(
    await screen.findByRole("heading", { name: "Join a watch room" }),
  ).toBeTruthy();
  expect(screen.getByRole("status").textContent).toBe(
    "Your previous room session could not be restored. Join again to continue.",
  );
  expect(identity.read(roomId)).toBeNull();
  expect(storage.values.size).toBe(0);
});

test("aborts an in-flight preflight when the room scope unmounts", async () => {
  let settle: (value: MembershipResult) => void = () => {};
  const membership = new Promise<MembershipResult>((resolve) => {
    settle = resolve;
  });
  const { verifyMembership } = setup({ membership });
  const signal = verifyMembership.mock.calls[0]?.[2];
  expect(signal?.aborted).toBe(false);

  cleanup();
  expect(signal?.aborted).toBe(true);
  settle(acceptedMembership);
  await membership;
  await Promise.resolve();
  expect(signal?.aborted).toBe(true);
});
