import { afterEach, expect, test, vi } from "vitest";
import * as reporting from "@/common/services/error-reporting";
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
  vi.useRealTimers();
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

const localId = "183cac1d-78fe-4d42-9871-0ddb2332812c";
const remoteId = "2c309fe6-1d2a-4f0d-8a8a-8d8f6a5b4c3d";
const publicationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const offerSdp =
  "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=mid:0\r\na=sendonly\r\na=candidate:1 1 udp 123 192.0.2.2 5001 typ host\r\n";

type VoiceRequest = Parameters<
  ConstructorParameters<typeof VoiceConnection>[0]["request"]
>[0];

class FixtureTrack {
  readyState = "live";
  enabled = true;
  kind = "audio";
  readonly stop = vi.fn(() => {
    this.readyState = "ended";
  });
  addEventListener(): void {}
}

class FixtureStream {
  constructor(private readonly tracks: FixtureTrack[]) {}
  getAudioTracks(): FixtureTrack[] {
    return this.tracks;
  }
  getTracks(): FixtureTrack[] {
    return this.tracks;
  }
}

class FixturePeer extends EventTarget {
  connectionState: RTCPeerConnectionState = "new";
  iceConnectionState: RTCIceConnectionState = "new";
  iceGatheringState: RTCIceGatheringState = "complete";
  localDescription: RTCSessionDescriptionInit | null = null;
  readonly close = vi.fn(() => {
    this.connectionState = "closed";
  });

  constructor(private readonly configuration: RTCConfiguration) {
    super();
    peers.push(this);
  }

  getConfiguration(): RTCConfiguration {
    return this.configuration;
  }

  addTransceiver(): { mid: string; setCodecPreferences: () => void } {
    return { mid: "0", setCodecPreferences: () => undefined };
  }

  async createOffer(): Promise<RTCSessionDescriptionInit> {
    return { type: "offer", sdp: offerSdp };
  }

  async createAnswer(): Promise<RTCSessionDescriptionInit> {
    return {
      type: "answer",
      sdp: "fixture-answer\r\na=candidate:1 1 udp 123 192.0.2.2 5001 typ host\r\n",
    };
  }

  async setLocalDescription(value: RTCSessionDescriptionInit): Promise<void> {
    this.localDescription = value;
    if (value.type === "answer") this.markConnected();
  }

  async setRemoteDescription(value: RTCSessionDescriptionInit): Promise<void> {
    if (value.type === "answer") this.markConnected();
    if (value.type === "offer") this.receiveRemoteAudio();
  }

  markConnected(): void {
    if (
      this.connectionState === "connected" ||
      this.connectionState === "closed"
    )
      return;
    this.connectionState = "connected";
    this.dispatchEvent(new Event("connectionstatechange"));
  }

  private receiveRemoteAudio(): void {
    const event = new Event("track");
    Object.assign(event, {
      track: new FixtureTrack(),
      transceiver: { mid: "1" },
    });
    this.dispatchEvent(event);
  }
}

const peers: FixturePeer[] = [];

function session(participantId: string, publication: string | null) {
  return {
    participantId,
    status: "CONNECTED" as const,
    micStatus: "UNMUTED" as const,
    publicationId: publication,
    updatedAt: 1,
  };
}

function installVoiceMedia(getUserMedia: () => Promise<MediaStream>): void {
  peers.length = 0;
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  vi.stubGlobal("RTCPeerConnection", FixturePeer);
  vi.stubGlobal(
    "RTCRtpSender",
    class {
      static getCapabilities(): { codecs: [] } {
        return { codecs: [] };
      }
    },
  );
  vi.stubGlobal(
    "MediaStream",
    class {
      constructor(private readonly tracks: FixtureTrack[] = []) {}
      getAudioTracks(): FixtureTrack[] {
        return this.tracks;
      }
      getTracks(): FixtureTrack[] {
        return this.tracks;
      }
    },
  );
  vi.stubGlobal(
    "Audio",
    class {
      srcObject: unknown = null;
      autoplay = false;
      play = vi.fn(async () => undefined);
      pause = vi.fn();
    },
  );
  vi.stubGlobal(
    "AudioContext",
    class {
      state = "running";
      close = vi.fn(async () => undefined);
      createAnalyser = () => ({
        fftSize: 512,
        getFloatTimeDomainData: (samples: Float32Array) => samples.fill(0),
      });
      createMediaStreamSource = () => ({ connect: vi.fn() });
      addEventListener = vi.fn();
      removeEventListener = vi.fn();
    },
  );
}

type VoiceFixtureResult = [
  { type: string; payload: unknown } | null,
  "NOT_FOUND" | "UNAVAILABLE" | "FORBIDDEN" | null,
];

function voiceSession(
  request: (command: VoiceRequest) => Promise<VoiceFixtureResult>,
  updates: VoiceView[],
  recoveryIntervalMs = 2_000,
) {
  return new VoiceConnection({
    participantId: localId,
    settings: { ...settings, voiceRecoveryIntervalMs: recoveryIntervalMs },
    request: request as ConstructorParameters<
      typeof VoiceConnection
    >[0]["request"],
    update: (view) => updates.push(view),
  });
}

function successfulSignaling(sent: VoiceRequest[]) {
  return async (command: VoiceRequest): Promise<VoiceFixtureResult> => {
    sent.push(command);
    switch (command.type) {
      case "voice.turn.credentials":
        return [
          {
            type: "voice.turn.credentials.issued",
            payload: { iceServers: [{ urls: "stun:fixture.invalid" }] },
          },
          null,
        ];
      case "voice.publisher.session.create":
        return [
          {
            type: "voice.publisher.session.created",
            payload: { publicationId },
          },
          null,
        ];
      case "voice.publisher.offer":
        return [
          {
            type: "voice.publisher.answer",
            payload: {
              description: { type: "answer", sdp: "fixture-answer" },
            },
          },
          null,
        ];
      case "voice.subscriber.session.create":
        return [
          {
            type: "voice.subscriber.session.created",
            payload: { subscriptionId: crypto.randomUUID() },
          },
          null,
        ];
      case "voice.subscriber.offer.request":
        return [
          {
            type: "voice.subscriber.offer",
            payload: {
              mid: "1",
              description: { type: "offer", sdp: offerSdp },
            },
          },
          null,
        ];
      case "voice.subscriber.answer":
        return [
          { type: "voice.subscriber.answer.accepted", payload: {} },
          null,
        ];
      case "voice.publisher.mute":
        return [
          {
            type: "voice.publisher.mute.updated",
            payload: session(localId, publicationId),
          },
          null,
        ];
      case "voice.publisher.connected":
        return [{ type: "voice.publisher.connected.ack", payload: {} }, null];
      case "voice.subscriber.connected":
        return [{ type: "voice.subscriber.connected.ack", payload: {} }, null];
      case "voice.publisher.session.close":
        return [{ type: "voice.publisher.session.closed", payload: {} }, null];
      case "voice.subscriber.session.close":
        return [{ type: "voice.subscriber.session.closed", payload: {} }, null];
    }
  };
}

test("waits for a publication after microphone denial and keeps the listening session during capture", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  let allowed = false;
  const track = new FixtureTrack();
  installVoiceMedia(async () => {
    if (!allowed) throw new DOMException("denied", "NotAllowedError");
    return new FixtureStream([track]) as unknown as MediaStream;
  });
  const sent: VoiceRequest[] = [];
  const updates: VoiceView[] = [];
  const voice = voiceSession(successfulSignaling(sent), updates);

  voice.synchronize(true, []);
  await vi.waitFor(() =>
    expect(updates.at(-1)).toEqual(
      expect.objectContaining({
        capture: "unavailable",
        captureIssue: "denied",
        published: false,
      }),
    ),
  );
  expect(peers).toHaveLength(0);
  expect(sent).toEqual([]);
  voice.synchronize(true, [session(remoteId, publicationId)]);
  await vi.waitFor(() =>
    expect(updates.at(-1)?.receivers.get(remoteId)).toBe("CONNECTED"),
  );
  expect(sent.map(({ type }) => type)).toEqual([
    "voice.turn.credentials",
    "voice.subscriber.session.create",
    "voice.subscriber.offer.request",
    "voice.subscriber.answer",
    "voice.subscriber.connected",
  ]);
  expect(sent.some(({ type }) => type === "voice.publisher.offer")).toBe(false);
  expect(peers).toHaveLength(1);

  allowed = true;
  voice.capture();
  await vi.waitFor(() =>
    expect(
      sent.filter(({ type }) => type === "voice.publisher.offer"),
    ).toHaveLength(1),
  );
  expect(
    sent.filter(({ type }) => type === "voice.publisher.session.create"),
  ).toHaveLength(1);
  expect(peers).toHaveLength(2);
  expect(peers[0].close).not.toHaveBeenCalled();
  expect(updates.at(-1)).toEqual(
    expect.objectContaining({ capture: "available", published: true }),
  );
  expect(warn).toHaveBeenCalledWith(
    "Microphone capture failed.",
    "NotAllowedError",
  );
  voice.dispose();
});

test("can subscribe while permission is pending and publish later on a different peer", async () => {
  vi.useFakeTimers();
  let grant!: (stream: MediaStream) => void;
  installVoiceMedia(
    () =>
      new Promise<MediaStream>((resolve) => {
        grant = resolve;
      }),
  );
  const sent: VoiceRequest[] = [];
  const updates: VoiceView[] = [];
  const voice = voiceSession(successfulSignaling(sent), updates);
  voice.synchronize(true, []);
  await vi.advanceTimersByTimeAsync(0);
  expect(sent).toEqual([]);
  voice.synchronize(true, [session(remoteId, publicationId)]);
  await vi.advanceTimersByTimeAsync(0);
  expect(updates.at(-1)?.receivers.get(remoteId)).toBe("CONNECTED");
  grant(new FixtureStream([new FixtureTrack()]) as unknown as MediaStream);
  await vi.advanceTimersByTimeAsync(0);
  expect(
    sent
      .map(({ type }) => type)
      .filter(
        (type) =>
          type !== "voice.publisher.mute" &&
          type !== "voice.publisher.connected",
      ),
  ).toEqual([
    "voice.turn.credentials",
    "voice.subscriber.session.create",
    "voice.subscriber.offer.request",
    "voice.subscriber.answer",
    "voice.subscriber.connected",
    "voice.turn.credentials",
    "voice.publisher.session.create",
    "voice.publisher.offer",
  ]);
  expect(peers).toHaveLength(2);
  expect(updates.at(-1)?.receivers.get(remoteId)).toBe("CONNECTED");
  voice.dispose();
});

test("keeps the microphone and publication while muted", async () => {
  const track = new FixtureTrack();
  installVoiceMedia(
    async () => new FixtureStream([track]) as unknown as MediaStream,
  );
  const sent: VoiceRequest[] = [];
  const updates: VoiceView[] = [];
  const voice = voiceSession(successfulSignaling(sent), updates);

  voice.synchronize(true, []);
  await vi.waitFor(() =>
    expect(updates.at(-1)).toEqual(
      expect.objectContaining({
        capture: "available",
        published: true,
        muted: false,
      }),
    ),
  );

  voice.toggleMute();
  await vi.waitFor(() =>
    expect(sent).toContainEqual({
      type: "voice.publisher.mute",
      payload: { publicationId, micStatus: "MUTED" },
    }),
  );
  expect(track.enabled).toBe(false);
  expect(track.stop).not.toHaveBeenCalled();
  expect(updates.at(-1)).toEqual(
    expect.objectContaining({
      muted: true,
      published: true,
      capture: "available",
    }),
  );
  expect(
    sent.some(({ type }) => type === "voice.subscriber.session.create"),
  ).toBe(false);
  voice.dispose();
});

test("retries a failed subscription and exposes manual recovery", async () => {
  installVoiceMedia(async () => {
    throw new DOMException("denied", "NotAllowedError");
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const sent: VoiceRequest[] = [];
  const updates: VoiceView[] = [];
  let rejectSubscribe = true;
  const voice = voiceSession(
    async (command) => {
      if (command.type === "voice.subscriber.session.create") {
        sent.push(command);
        if (rejectSubscribe) return [null, "NOT_FOUND"];
      }
      return successfulSignaling(sent)(command);
    },
    updates,
    1,
  );

  voice.synchronize(true, [session(remoteId, publicationId)]);
  await vi.waitFor(() =>
    expect(updates.at(-1)?.subscriptionUnavailable).toBe(true),
  );
  expect(updates.at(-1)?.subscriptionMessage).toContain("could not be found");
  expect(
    sent.filter((command) => command.type === "voice.subscriber.session.create")
      .length,
  ).toBeGreaterThan(settings.maxVoiceRecoveryAttempts);

  rejectSubscribe = false;
  voice.retry();
  await vi.waitFor(() =>
    expect(updates.at(-1)?.receivers.get(remoteId)).toBe("CONNECTED"),
  );
  expect(updates.at(-1)?.subscriptionUnavailable).toBe(false);
  expect(updates.at(-1)?.subscriptionMessage).toBeUndefined();
  voice.dispose();
});

test("keeps mute across a publication snapshot update without replacing the peer", async () => {
  const track = new FixtureTrack();
  installVoiceMedia(
    async () => new FixtureStream([track]) as unknown as MediaStream,
  );
  const sent: VoiceRequest[] = [];
  const updates: VoiceView[] = [];
  const voice = voiceSession(successfulSignaling(sent), updates);

  voice.synchronize(true, []);
  await vi.waitFor(() => expect(updates.at(-1)?.published).toBe(true));
  voice.toggleMute();
  await vi.waitFor(() => expect(updates.at(-1)?.muted).toBe(true));

  voice.synchronize(false, [session(remoteId, publicationId)]);
  expect(peers[0]?.close).not.toHaveBeenCalled();
  expect(updates.at(-1)?.muted).toBe(true);

  voice.synchronize(true, [session(remoteId, publicationId)]);
  await vi.waitFor(() =>
    expect(updates.at(-1)?.receivers.get(remoteId)).toBe("CONNECTED"),
  );
  expect(updates.at(-1)?.muted).toBe(true);
  expect(peers).toHaveLength(2);
  expect(peers[0].close).not.toHaveBeenCalled();
  expect(
    sent.filter(({ type }) => type === "voice.publisher.session.create"),
  ).toHaveLength(1);
  voice.dispose();
});

test.each(["snapshot", "gathering"])(
  "receives independently during %s and keeps capture",
  async (phase) => {
    vi.useFakeTimers();
    const track = new FixtureTrack();
    const capture = vi.fn(
      async () => new FixtureStream([track]) as unknown as MediaStream,
    );
    installVoiceMedia(capture);
    const remote = [session(remoteId, publicationId)];
    const sent: VoiceRequest[] = [];
    const updates: VoiceView[] = [];
    const voice = voiceSession(successfulSignaling(sent), updates);
    if (phase === "gathering") {
      vi.spyOn(
        FixturePeer.prototype,
        "setLocalDescription",
      ).mockImplementationOnce(async function (this: FixturePeer, description) {
        this.localDescription = description;
        this.iceGatheringState = "gathering";
      });
      voice.synchronize(true, []);
      await vi.advanceTimersByTimeAsync(0);
      expect(peers[0].iceGatheringState).toBe("gathering");
      voice.toggleMute();
    }
    voice.synchronize(true, remote);
    await vi.advanceTimersByTimeAsync(0);
    if (phase === "gathering") {
      expect(peers[0].close).not.toHaveBeenCalled();
      expect(updates.at(-1)?.receivers.get(remoteId)).toBe("CONNECTED");
      expect(
        sent.some(
          (command) => command.type === "voice.publisher.session.create",
        ),
      ).toBe(false);
      expect(peers[1].getConfiguration().iceServers).toEqual([
        { urls: "stun:fixture.invalid" },
      ]);
      peers[0].iceGatheringState = "complete";
      peers[0].dispatchEvent(new Event("icegatheringstatechange"));
      await vi.advanceTimersByTimeAsync(0);
      expect(track.enabled).toBe(false);
    }
    expect(peers).toHaveLength(2);
    expect(
      sent
        .filter(
          ({ type }) =>
            type === "voice.publisher.session.create" ||
            type === "voice.publisher.offer",
        )
        .map(({ type }) => type),
    ).toEqual(["voice.publisher.session.create", "voice.publisher.offer"]);
    expect(
      sent
        .filter(
          ({ type }) =>
            type === "voice.subscriber.session.create" ||
            type === "voice.subscriber.answer",
        )
        .map(({ type }) => type),
    ).toEqual(["voice.subscriber.session.create", "voice.subscriber.answer"]);
    expect(updates.at(-1)?.receivers.get(remoteId)).toBe("CONNECTED");
    expect(updates.at(-1)?.published).toBe(true);
    expect(updates.some((view) => view.status === "RECONNECTING")).toBe(false);
    expect(capture).toHaveBeenCalledOnce();
    expect(track.stop).not.toHaveBeenCalled();
    voice.dispose();
  },
);

test("a subscription completes while a publication is awaiting its answer", async () => {
  vi.useFakeTimers();
  installVoiceMedia(
    async () =>
      new FixtureStream([new FixtureTrack()]) as unknown as MediaStream,
  );
  const sent: VoiceRequest[] = [];
  const signal = successfulSignaling(sent);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const voice = voiceSession(async (command) => {
    const result = signal(command);
    if (command.type === "voice.publisher.offer") await gate;
    return result;
  }, []);
  voice.synchronize(true, []);
  await vi.advanceTimersByTimeAsync(0);
  voice.synchronize(true, [session(remoteId, publicationId)]);
  await vi.advanceTimersByTimeAsync(0);
  expect(sent.map(({ type }) => type)).toEqual([
    "voice.turn.credentials",
    "voice.publisher.session.create",
    "voice.publisher.offer",
    "voice.turn.credentials",
    "voice.subscriber.session.create",
    "voice.subscriber.offer.request",
    "voice.subscriber.answer",
    "voice.subscriber.connected",
  ]);
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(
    sent.filter(({ type }) => type === "voice.subscriber.answer"),
  ).toHaveLength(1);
  expect(peers).toHaveLength(2);
  voice.dispose();
});

function startGathering() {
  vi.useFakeTimers();
  installVoiceMedia(
    async () =>
      new FixtureStream([new FixtureTrack()]) as unknown as MediaStream,
  );
  vi.spyOn(FixturePeer.prototype, "setLocalDescription").mockImplementation(
    async function (this: FixturePeer, value) {
      this.localDescription = value;
      this.iceGatheringState = "gathering";
    },
  );
  const sent: VoiceRequest[] = [];
  const updates: VoiceView[] = [];
  const voice = voiceSession(successfulSignaling(sent), updates);
  voice.synchronize(true, []);
  return { voice, sent, updates };
}

function addCandidate(peer: FixturePeer, type: RTCIceCandidateType) {
  const description = peer.localDescription!;
  description.sdp += `a=candidate:1 1 udp 123 192.0.2.1 5000 typ ${type}\r\n`;
  peer.dispatchEvent(new Event("icecandidate"));
}

test.each(["srflx", "relay"] as const)(
  "submits a lone %s candidate at 1500 ms",
  async (type) => {
    const { voice, sent } = startGathering();
    await vi.advanceTimersByTimeAsync(100);
    addCandidate(peers[0], type);
    await vi.advanceTimersByTimeAsync(1399);
    expect(sent.map((command) => command.type)).toEqual([
      "voice.turn.credentials",
    ]);
    await vi.advanceTimersByTimeAsync(1);
    expect(
      sent.some((command) => command.type === "voice.publisher.offer"),
    ).toBe(true);
    voice.dispose();
  },
);

test("pooled receivers answer with both paths immediately while the publisher waits for a late relay", async () => {
  const debug = vi.spyOn(console, "debug").mockImplementation(() => {});
  const { voice, sent } = startGathering();
  await vi.advanceTimersByTimeAsync(0);
  voice.synchronize(true, [session(remoteId, publicationId)]);
  await vi.advanceTimersByTimeAsync(0);
  const [sender, receiver] = peers;
  expect(
    peers.map((peer) => peer.getConfiguration().iceCandidatePoolSize),
  ).toEqual([1, 1]);
  addCandidate(receiver, "srflx");
  await vi.advanceTimersByTimeAsync(100);
  addCandidate(receiver, "relay");
  await vi.advanceTimersByTimeAsync(0);
  expect(
    sent.filter((command) => command.type === "voice.subscriber.answer"),
  ).toHaveLength(1);
  expect(debug).toHaveBeenCalledWith(
    "Voice ICE gathering",
    expect.objectContaining({
      description: "answer",
      srflxMs: 0,
      relayMs: 100,
      elapsedMs: 100,
    }),
  );
  expect(JSON.stringify(debug.mock.calls)).not.toContain("192.0.2.1");
  await vi.advanceTimersByTimeAsync(2000);
  expect(
    sent.some((command) => command.type === "voice.publisher.session.create"),
  ).toBe(false);
  addCandidate(sender, "relay");
  await vi.advanceTimersByTimeAsync(0);
  expect(sent.some((command) => command.type === "voice.publisher.offer")).toBe(
    true,
  );
  voice.dispose();
});

test.each(["complete", "deadline"])(
  "rejects candidate-free SDP at %s and recovers only the failed peer",
  async (end) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { voice, sent } = startGathering();
    await vi.advanceTimersByTimeAsync(0);
    const peer = peers[0];
    peer.localDescription!.sdp = "v=0\r\n";
    if (end === "complete") {
      peer.iceGatheringState = "complete";
      peer.dispatchEvent(new Event("icegatheringstatechange"));
    } else await vi.advanceTimersByTimeAsync(10_000);
    await vi.advanceTimersByTimeAsync(settings.voiceRecoveryIntervalMs);
    expect(peer.close).toHaveBeenCalledOnce();
    expect(peers).toHaveLength(2);
    expect(sent.map((command) => command.type)).toEqual([
      "voice.turn.credentials",
      "voice.turn.credentials",
    ]);
    voice.dispose();
  },
);
test("sends host-only SDP at 10 seconds without restarting a slow connection", async () => {
  vi.spyOn(FixturePeer.prototype, "setRemoteDescription").mockResolvedValue();
  const { voice, sent, updates } = startGathering();
  await vi.advanceTimersByTimeAsync(0);
  const peer = peers[0]!;
  peer.dispatchEvent(new Event("icecandidateerror"));
  await vi.advanceTimersByTimeAsync(9_999);
  expect(peers).toHaveLength(1);
  expect(sent.map(({ type }) => type)).toEqual(["voice.turn.credentials"]);
  await vi.advanceTimersByTimeAsync(1);
  expect(sent.some((command) => command.type === "voice.publisher.offer")).toBe(
    true,
  );
  await vi.advanceTimersByTimeAsync(30_000);
  expect(sent.slice(0, 3).map(({ type }) => type)).toEqual([
    "voice.turn.credentials",
    "voice.publisher.session.create",
    "voice.publisher.offer",
  ]);
  expect(
    sent.filter(({ type }) => type === "voice.publisher.session.create"),
  ).toHaveLength(1);
  expect(
    sent.filter(({ type }) => type === "voice.publisher.offer"),
  ).toHaveLength(1);
  expect(peers).toHaveLength(1);
  expect(peer.close).not.toHaveBeenCalled();
  expect(sent.some((c) => c.type === "voice.publisher.connected")).toBe(false);
  peer.markConnected();
  await vi.advanceTimersByTimeAsync(0);
  expect(
    sent.filter((c) => c.type === "voice.publisher.connected"),
  ).toHaveLength(1);
  expect(updates.at(-1)?.status).toBe("CONNECTED");
  voice.dispose();
});

test.each(["ice", "peer"])(
  "releases pending gathering on %s failure and retries once",
  async (source) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { voice, sent } = startGathering();
    await vi.advanceTimersByTimeAsync(0);
    const peer = peers[0]!;
    if (source === "ice") {
      peer.iceConnectionState = "failed";
      peer.dispatchEvent(new Event("iceconnectionstatechange"));
    } else {
      peer.connectionState = "failed";
      peer.dispatchEvent(new Event("connectionstatechange"));
    }
    await vi.advanceTimersByTimeAsync(settings.voiceRecoveryIntervalMs);
    expect(peer.close).toHaveBeenCalledOnce();
    expect(peers).toHaveLength(2);
    expect(sent.map(({ type }) => type)).toEqual([
      "voice.turn.credentials",
      "voice.turn.credentials",
    ]);
    voice.dispose();
  },
);

test.each(["gathering", "answer"])(
  "leaves no timers when disposed during publication (%s)",
  async (phase) => {
    vi.useFakeTimers();
    const track = new FixtureTrack();
    installVoiceMedia(
      async () => new FixtureStream([track]) as unknown as MediaStream,
    );
    const voice = voiceSession(successfulSignaling([]), []);
    if (phase === "gathering") {
      vi.spyOn(FixturePeer.prototype, "setLocalDescription").mockImplementation(
        async function (this: FixturePeer, value) {
          this.localDescription = value;
          this.iceGatheringState = "gathering";
        },
      );
    } else {
      // Exit as the browser completes the answer, before publish resumes.
      vi.spyOn(
        FixturePeer.prototype,
        "setRemoteDescription",
      ).mockImplementation(async () => voice.dispose());
    }

    voice.synchronize(true, []);
    await vi.advanceTimersByTimeAsync(0);
    if (phase === "gathering") {
      expect(peers[0]?.iceGatheringState).toBe("gathering");
      expect(vi.getTimerCount()).toBe(2);
      voice.dispose();
    }
    expect(track.stop).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  },
);

test("does not schedule subscription retries for a rejection arriving after exit", async () => {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  installVoiceMedia(async () => {
    throw new DOMException("denied", "NotAllowedError");
  });
  const signal = successfulSignaling([]);
  const voice = voiceSession(async (command) => {
    if (command.type !== "voice.subscriber.session.create")
      return signal(command);
    voice.dispose();
    return [null, "NOT_FOUND"];
  }, []);

  voice.synchronize(true, [session(remoteId, publicationId)]);
  await vi.advanceTimersByTimeAsync(0);
  expect(peers[0]?.close).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

test("ignores late room updates and capture actions after exit", () => {
  const capture = vi.fn(
    async () => new FixtureStream([]) as unknown as MediaStream,
  );
  installVoiceMedia(capture);
  const voice = voiceSession(successfulSignaling([]), []);
  voice.dispose();
  voice.synchronize(true, []);
  voice.capture();
  expect(capture).not.toHaveBeenCalled();
});

test("releases capture, playback and the peer connection on disposal", async () => {
  const track = new FixtureTrack();
  installVoiceMedia(
    async () => new FixtureStream([track]) as unknown as MediaStream,
  );
  const sent: VoiceRequest[] = [];
  const updates: VoiceView[] = [];
  const voice = voiceSession(successfulSignaling(sent), updates);

  voice.synchronize(true, [session(remoteId, publicationId)]);
  await vi.waitFor(() =>
    expect(updates.at(-1)?.receivers.get(remoteId)).toBe("CONNECTED"),
  );

  voice.dispose();
  expect(track.stop).toHaveBeenCalled();
  expect(peers[0]?.close).toHaveBeenCalled();
  const updatesAfterDispose = updates.length;
  voice.synchronize(true, []);
  expect(updates).toHaveLength(updatesAfterDispose);
});

test("two receiving peers isolate identical mids and recover independently of the microphone", async () => {
  const report = vi.spyOn(reporting, "reportError");
  vi.useFakeTimers();
  const track = new FixtureTrack();
  installVoiceMedia(
    async () => new FixtureStream([track]) as unknown as MediaStream,
  );
  const sent: VoiceRequest[] = [];
  const updates: VoiceView[] = [];
  const voice = voiceSession(successfulSignaling(sent), updates);
  voice.synchronize(true, []);
  await vi.advanceTimersByTimeAsync(0);
  const other = crypto.randomUUID();
  voice.synchronize(true, [
    session(remoteId, publicationId),
    session(other, crypto.randomUUID()),
  ]);
  await vi.advanceTimersByTimeAsync(0);
  expect(peers).toHaveLength(3);
  expect(updates.at(-1)?.receivers).toEqual(
    new Map([
      [remoteId, "CONNECTED"],
      [other, "CONNECTED"],
    ]),
  );
  const [mic, first, second] = peers;
  first.connectionState = "failed";
  first.dispatchEvent(new Event("connectionstatechange"));
  await vi.advanceTimersByTimeAsync(settings.voiceRecoveryIntervalMs);
  expect(peers).toHaveLength(4);
  expect(first.close).toHaveBeenCalledOnce();
  expect(mic.close).not.toHaveBeenCalled();
  expect(second.close).not.toHaveBeenCalled();
  expect(
    sent.filter((command) => command.type === "voice.publisher.offer"),
  ).toHaveLength(1);
  expect(updates.at(-1)?.receivers).toEqual(
    new Map([
      [remoteId, "CONNECTED"],
      [other, "CONNECTED"],
    ]),
  );
  mic.connectionState = "failed";
  mic.dispatchEvent(new Event("connectionstatechange"));
  await vi.advanceTimersByTimeAsync(settings.voiceRecoveryIntervalMs);
  expect(
    sent.filter((command) => command.type === "voice.publisher.offer"),
  ).toHaveLength(2);
  expect(second.close).not.toHaveBeenCalled();
  expect(peers[3].close).not.toHaveBeenCalled();
  expect(track.stop).not.toHaveBeenCalled();
  expect(report).not.toHaveBeenCalled();
  voice.dispose();
  for (const peer of peers) expect(peer.close).toHaveBeenCalledOnce();
});

test("signals nineteen independent receivers within the room request budget", async () => {
  vi.useFakeTimers();
  installVoiceMedia(() => new Promise<MediaStream>(() => {}));
  const sent: VoiceRequest[] = [];
  const updates: VoiceView[] = [];
  const signal = successfulSignaling(sent);
  let active = 0;
  let peak = 0;
  const voice = voiceSession(async (command) => {
    active++;
    peak = Math.max(active, peak);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active--;
    return signal(command);
  }, updates);
  voice.synchronize(
    true,
    Array.from({ length: 19 }, () =>
      session(crypto.randomUUID(), crypto.randomUUID()),
    ),
  );
  await vi.advanceTimersByTimeAsync(500);
  expect(peak).toBeLessThan(16);
  expect(peak).toBeGreaterThan(1);
  expect(peers).toHaveLength(19);
  expect(updates.at(-1)?.receivers.size).toBe(19);
  expect(sent.filter((c) => c.type === "voice.subscriber.answer")).toHaveLength(
    19,
  );
  voice.dispose();
});

test.each(["offline", "unexpected", "denied"])(
  "handles a %s receiver cleanup failure without dropping the publisher",
  async (mode) => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    installVoiceMedia(
      async () =>
        new FixtureStream([new FixtureTrack()]) as unknown as MediaStream,
    );
    const sent: VoiceRequest[] = [];
    const signal = successfulSignaling(sent);
    const updates: VoiceView[] = [];
    const removals: VoiceRequest[] = [];
    const voice = voiceSession(async (command) => {
      if (command.type === "voice.subscriber.session.close") {
        removals.push(command);
        if (removals.length === 1) {
          if (mode === "unexpected") throw "private";
          if (mode === "denied") return [null, "FORBIDDEN"];
          return [null, "UNAVAILABLE"];
        }
      }
      return signal(command);
    }, updates);
    voice.synchronize(true, [session(remoteId, publicationId)]);
    await vi.advanceTimersByTimeAsync(0);
    voice.synchronize(true, []);
    await vi.advanceTimersByTimeAsync(0);
    if (mode === "offline") voice.synchronize(false, []);
    await vi.advanceTimersByTimeAsync(settings.voiceRecoveryIntervalMs);
    if (mode === "offline") {
      expect(removals).toHaveLength(1);
      voice.synchronize(true, []);
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(removals).toHaveLength(mode === "denied" ? 1 : 2);
    if (mode !== "denied") expect(removals[0]).toEqual(removals[1]);
    expect(updates.at(-1)?.published).toBe(true);
    expect(updates.at(-1)?.receivers.size).toBe(0);
    expect(sent.filter((c) => c.type === "voice.publisher.offer")).toHaveLength(
      1,
    );
    voice.dispose();
    expect(vi.getTimerCount()).toBe(0);
  },
);

test.each(["offline", "lost", "unexpected"])(
  "preserves the receiving peer after %s connectivity confirmation",
  async (mode) => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    installVoiceMedia(() => new Promise<MediaStream>(() => {}));
    const sessions = [session(remoteId, publicationId)];
    const signal = successfulSignaling([]);
    const updates: VoiceView[] = [];
    const reports: VoiceRequest[] = [];
    const voice = voiceSession(async (command) => {
      if (command.type === "voice.subscriber.connected") {
        reports.push(command);
        if (reports.length === 1) {
          if (mode === "offline") voice.synchronize(false, sessions);
          if (mode === "unexpected") throw "unexpected";
          return [null, "UNAVAILABLE"];
        }
      }
      return signal(command);
    }, updates);
    voice.synchronize(true, sessions);
    await vi.advanceTimersByTimeAsync(settings.voiceRecoveryIntervalMs);
    if (mode === "offline") voice.synchronize(true, sessions);
    await vi.advanceTimersByTimeAsync(0);
    expect(reports).toHaveLength(2);
    expect(reports[1]).toEqual(reports[0]);
    expect(peers).toHaveLength(1);
    expect(updates.at(-1)?.receivers.get(remoteId)).toBe("CONNECTED");
    voice.dispose();
  },
);

test("waits for publisher readiness and distinguishes a track from a connected receiver", async () => {
  vi.useFakeTimers();
  installVoiceMedia(() => new Promise<MediaStream>(() => {}));
  vi.spyOn(FixturePeer.prototype, "markConnected").mockImplementationOnce(
    () => {},
  );
  const sent: VoiceRequest[] = [];
  const updates: VoiceView[] = [];
  const voice = voiceSession(successfulSignaling(sent), updates);
  voice.synchronize(true, [
    { ...session(remoteId, publicationId), status: "CONNECTING" },
  ]);
  await vi.advanceTimersByTimeAsync(0);
  expect(sent).toEqual([]);
  voice.synchronize(true, [session(remoteId, publicationId)]);
  await vi.advanceTimersByTimeAsync(0);
  expect(updates.at(-1)?.receivers.get(remoteId)).toBe("SUBSCRIBING");
  expect(sent.some((c) => c.type === "voice.subscriber.connected")).toBe(false);
  peers[0].markConnected();
  await vi.advanceTimersByTimeAsync(0);
  expect(updates.at(-1)?.receivers.get(remoteId)).toBe("CONNECTED");
  expect(
    sent.filter((c) => c.type === "voice.subscriber.connected"),
  ).toHaveLength(1);
  voice.dispose();
});
