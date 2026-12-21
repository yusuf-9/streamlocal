// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import type {
  ParticipantPlayback,
  RoomPlayback,
  RoomSnapshot,
} from "@/shared/contracts/domain";
import type { PlaybackInput } from "@/shared/contracts/realtime";
import { PlaybackSession, type PlaybackView } from "./playback-session";
import { attachCaptions, attachVideo } from "./video-engine";

vi.mock("./video-engine", () => ({
  attachVideo: vi.fn(() => vi.fn()),
  attachCaptions: vi.fn(() => vi.fn()),
}));

const video: NonNullable<RoomSnapshot["video"]> = {
  id: "video",
  filename: "feature.mp4",
  fileSizeBytes: 100,
  durationSeconds: 170,
  width: 160,
  height: 90,
  frameRate: 25,
  videoCodec: "h264",
  audioCodec: null,
  hasSubtitles: true,
  availability: "PARTIALLY_AVAILABLE",
  availableDurationSeconds: 60,
  createdAt: 0,
};

const playing: RoomPlayback = {
  status: "PLAYING",
  positionSeconds: 3,
  updatedAt: 9_000,
};

function snapshot(
  overrides: Partial<RoomSnapshot> & {
    playback?: RoomPlayback;
    participantPlaybacks?: ParticipantPlayback[];
  } = {},
): RoomSnapshot {
  return {
    room: {
      id: "room",
      name: "Movie night",
      status: "ACTIVE",
      createdAt: 0,
      expiresAt: 90_000,
      hostParticipantId: "host",
    },
    selfParticipantId: "viewer",
    participants: [],
    messages: [],
    upload: null,
    video,
    voiceSessions: [],
    playback: playing,
    participantPlaybacks: [],
    ...overrides,
  };
}

function setup(
  options: {
    selfParticipantId?: string;
    connected?: boolean;
    snapshot?: RoomSnapshot;
  } = {},
) {
  vi.useFakeTimers();
  vi.setSystemTime(10_000);
  const send = vi.fn<(input: PlaybackInput) => void>();
  const views: PlaybackView[] = [];
  const current = options.snapshot ?? snapshot();
  const session = new PlaybackSession({
    path: "/media/",
    token: "fixture",
    intervalSeconds: 5,
    clock: () => Date.now(),
    send,
    onView: (view) => {
      views.push(view);
    },
  });
  session.update({
    snapshot: {
      ...current,
      selfParticipantId: options.selfParticipantId ?? current.selfParticipantId,
    },
    video: current.video ?? video,
    connected: options.connected ?? true,
  });
  const media = document.createElement("video");
  Object.defineProperty(media, "duration", { configurable: true, value: 60 });
  vi.spyOn(media, "pause").mockImplementation(() => {});
  const play = vi.spyOn(media, "play").mockResolvedValue();
  session.attach(media);
  return { session, media, send, views, play, current };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.mocked(attachVideo).mockReset();
  vi.mocked(attachVideo).mockImplementation(() => vi.fn());
  vi.mocked(attachCaptions).mockReset();
  vi.mocked(attachCaptions).mockImplementation(() => vi.fn());
});

function lastView(views: PlaybackView[]): PlaybackView {
  const view = views.at(-1);
  if (!view) throw new Error("PlaybackSession emitted no view.");
  return view;
}

test("viewer play and seek stay local while the host sends authoritative commands", () => {
  const viewer = setup();
  viewer.media.dispatchEvent(new Event("loadedmetadata"));
  viewer.send.mockClear();
  viewer.session.command("playback.pause", 4);
  expect(viewer.media.pause).toHaveBeenCalled();
  expect(viewer.send).toHaveBeenCalledWith({
    type: "playback.position",
    payload: { videoId: video.id, positionSeconds: 4, status: "PAUSED" },
  });
  expect(viewer.send).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: "playback.pause" }),
  );
  viewer.session.command("playback.seek", 90);
  expect(viewer.media.currentTime).toBe(60);
  viewer.session.dispose();

  const host = setup({ selfParticipantId: "host" });
  host.media.dispatchEvent(new Event("loadedmetadata"));
  host.send.mockClear();
  vi.mocked(host.media.pause).mockClear();
  host.session.command("playback.pause", 4);
  expect(host.send).toHaveBeenCalledWith({
    type: "playback.pause",
    payload: { videoId: video.id, positionSeconds: 4 },
  });
  expect(host.media.pause).not.toHaveBeenCalled();
  host.session.command("playback.seek", 90);
  expect(host.send).toHaveBeenCalledWith({
    type: "playback.seek",
    payload: { videoId: video.id, positionSeconds: 60 },
  });
  host.session.dispose();
});

test("host commands pause while reconnecting and reconnect realigns to the snapshot", () => {
  const host = setup({ selfParticipantId: "host" });
  host.media.dispatchEvent(new Event("loadedmetadata"));
  host.session.update({
    snapshot: snapshot({ selfParticipantId: "host" }),
    video,
    connected: false,
  });
  host.send.mockClear();
  host.session.command("playback.play", 4);
  expect(host.send).not.toHaveBeenCalled();

  const viewer = setup();
  viewer.media.dispatchEvent(new Event("loadedmetadata"));
  viewer.media.currentTime = 15;
  viewer.session.update({
    snapshot: snapshot(),
    video,
    connected: false,
  });
  viewer.session.reconcile();
  viewer.session.update({
    snapshot: snapshot({
      playback: { status: "ENDED", positionSeconds: 60, updatedAt: 11_000 },
    }),
    video,
    connected: true,
  });
  viewer.session.reconcile();
  expect(viewer.media.currentTime).toBe(0);
  expect(viewer.media.pause).toHaveBeenCalled();
  host.session.dispose();
  viewer.session.dispose();
});

test("succession leaves independent playback alone until manual sync uses the successor", () => {
  const { session, media } = setup();
  media.dispatchEvent(new Event("loadedmetadata"));
  media.currentTime = 19;
  session.update({
    snapshot: snapshot({
      room: {
        id: "room",
        name: "Movie night",
        status: "ACTIVE",
        createdAt: 0,
        expiresAt: 90_000,
        hostParticipantId: "successor",
      },
      participantPlaybacks: [
        {
          participantId: "successor",
          status: "PAUSED",
          positionSeconds: 12,
          timestamp: 9_500,
        },
      ],
    }),
    video,
    connected: true,
  });
  expect(media.currentTime).toBe(19);
  session.syncWithHost();
  expect(media.currentTime).toBe(12);
  expect(media.pause).toHaveBeenCalled();
  session.dispose();
});

test("manual sync adopts a fresher host report and otherwise follows the room anchor", () => {
  const { session, media } = setup();
  media.dispatchEvent(new Event("loadedmetadata"));
  media.currentTime = 15;
  session.update({
    snapshot: snapshot({
      participantPlaybacks: [
        {
          participantId: "host",
          timestamp: 10_000,
          status: "PLAYING",
          positionSeconds: 2,
        },
      ],
    }),
    video,
    connected: true,
  });
  expect(media.currentTime).toBe(15);
  session.syncWithHost();
  expect(media.currentTime).toBe(2);
  session.dispose();
});

test("holds a growing-playlist seek until the target is available", () => {
  const { session, media } = setup();
  Object.defineProperty(media, "duration", { configurable: true, value: 30 });
  media.dispatchEvent(new Event("loadedmetadata"));
  session.update({
    snapshot: snapshot({
      playback: { status: "PLAYING", positionSeconds: 54, updatedAt: 10_000 },
    }),
    video,
    connected: true,
  });
  session.reconcile();
  expect(media.currentTime).toBe(30);
  Object.defineProperty(media, "duration", { value: 60 });
  media.dispatchEvent(new Event("durationchange"));
  expect(media.currentTime).toBe(54);
  media.currentTime = 56;
  media.dispatchEvent(new Event("durationchange"));
  expect(media.currentTime).toBe(56);
  session.dispose();
});

test("ended completion reports playback.end only for a connected host", () => {
  const host = setup({
    selfParticipantId: "host",
    snapshot: snapshot({
      selfParticipantId: "host",
      video: { ...video, availability: "FULLY_AVAILABLE" },
    }),
  });
  host.media.dispatchEvent(new Event("loadedmetadata"));
  host.send.mockClear();
  host.session.finish();
  expect(host.send).toHaveBeenCalledWith({
    type: "playback.end",
    payload: { videoId: video.id, positionSeconds: 60 },
  });
  host.session.dispose();

  const incomplete = setup({ selfParticipantId: "host" });
  incomplete.media.dispatchEvent(new Event("loadedmetadata"));
  incomplete.send.mockClear();
  incomplete.session.finish();
  expect(incomplete.send).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: "playback.end" }),
  );
  incomplete.session.dispose();
});

test("autoplay denial blocks locally and an unexpected rejection asks for retry", async () => {
  const { session, media, play, views } = setup();
  play.mockRejectedValueOnce(new DOMException("blocked", "NotAllowedError"));
  media.dispatchEvent(new Event("loadedmetadata"));
  await Promise.resolve();
  expect(lastView(views).blocked).toBe(true);

  play.mockRejectedValueOnce("private details");
  session.command("playback.play", 4);
  await Promise.resolve();
  expect(lastView(views).error).toBe(
    "Video could not play. Retry playback or use a compatible browser.",
  );
  expect(JSON.stringify(views)).not.toContain("private details");
  session.dispose();
});

test("ignores a stale play rejection after a newer pause intent", async () => {
  let rejectPlay!: (reason: unknown) => void;
  const { session, media, play, views } = setup();
  play.mockReturnValueOnce(
    new Promise<void>((_resolve, reject) => {
      rejectPlay = reject;
    }),
  );
  media.dispatchEvent(new Event("loadedmetadata"));
  session.command("playback.pause", 4);
  rejectPlay(new Error("stale failure"));
  await Promise.resolve();
  expect(lastView(views).error).toBe("");
  expect(lastView(views).playing).toBe(false);
  session.dispose();
});

test("a stalled buffering state becomes an actionable playback error", () => {
  const { session, media, views } = setup();
  media.dispatchEvent(new Event("loadedmetadata"));
  media.dispatchEvent(new Event("waiting"));
  vi.advanceTimersByTime(20_000);
  expect(lastView(views).error).toBe(
    "Video could not load in time. Check your connection and retry.",
  );
  session.dispose();
});

test("subtitle failure stays local and retrying captions does not reload video", () => {
  const destroyVideo = vi.fn();
  vi.mocked(attachVideo).mockReturnValue(destroyVideo);
  vi.mocked(attachCaptions).mockImplementation(
    (_media, _path, _token, failed) => {
      failed();
      return vi.fn();
    },
  );
  const { session, views } = setup();
  session.setCaptions(true);
  expect(lastView(views).subtitleError).toBe(true);
  expect(lastView(views).captions).toBe(false);
  expect(lastView(views).error).toBe("");
  expect(destroyVideo).not.toHaveBeenCalled();
  session.setCaptions(true);
  expect(attachCaptions).toHaveBeenCalledTimes(2);
  session.dispose();
});

test("samples every five seconds and disposal ignores later media callbacks", () => {
  const destroy = vi.fn();
  vi.mocked(attachVideo).mockReturnValue(destroy);
  const { session, media, send, views } = setup();
  media.dispatchEvent(new Event("loadedmetadata"));
  send.mockClear();
  vi.advanceTimersByTime(5_000);
  expect(send).toHaveBeenCalledTimes(1);
  const emitted = views.length;
  session.dispose();
  expect(destroy).toHaveBeenCalledTimes(1);
  media.dispatchEvent(new Event("waiting"));
  vi.advanceTimersByTime(5_000);
  expect(send).toHaveBeenCalledTimes(1);
  expect(views).toHaveLength(emitted);
});

test("retrying the same element fences media errors from the previous attachment", () => {
  const failures: Array<(message: string) => void> = [];
  vi.mocked(attachVideo).mockImplementation((_media, _path, _token, failed) => {
    failures.push(failed);
    return vi.fn();
  });
  const { session, media, views } = setup();
  session.dispose();
  session.attach(media);
  failures[0]?.("Old attachment failed");
  expect(views.some((view) => view.error === "Old attachment failed")).toBe(
    false,
  );
  failures[1]?.("Current attachment failed");
  expect(lastView(views).error).toBe("Current attachment failed");
  session.dispose();
});
