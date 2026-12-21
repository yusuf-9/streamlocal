// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { RoomSnapshot } from "@/shared/contracts/domain";
import VideoPlayer from "./VideoPlayer";
import { attachCaptions, attachVideo } from "../services/video-engine";

vi.mock("../services/video-engine", () => ({
  attachVideo: vi.fn(),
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
  hasSubtitles: false,
  availability: "PARTIALLY_AVAILABLE",
  availableDurationSeconds: 60,
  createdAt: 0,
};

function setup() {
  vi.useFakeTimers();
  vi.setSystemTime(10000);
  const send = vi.fn();
  const pause = vi
    .spyOn(HTMLMediaElement.prototype, "pause")
    .mockImplementation(() => {});
  const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  const snapshot: RoomSnapshot = {
    room: {
      id: "room",
      name: "Movie night",
      status: "ACTIVE",
      createdAt: 0,
      expiresAt: 90000,
      hostParticipantId: "host",
    },
    selfParticipantId: "viewer",
    participants: [],
    messages: [],
    upload: null,
    video,
    voiceSessions: [],
    playback: { status: "PLAYING", positionSeconds: 3, updatedAt: 9000 },
    participantPlaybacks: [],
  };
  const props = {
    snapshot,
    video,
    token: "fixture",
    connected: true,
    send,
    intervalSeconds: 5,
  };
  const result = render(<VideoPlayer {...props} />);
  const media = result.container.querySelector("video")!;
  return { ...result, props, media, send, pause, play };
}
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("samples every five seconds and reports waiting without sending a host command", () => {
  const { media, send } = setup();
  fireEvent.loadedMetadata(media);
  expect(media.currentTime).toBe(4);
  fireEvent.waiting(media);
  expect(screen.getByRole("status").textContent).toBe("Buffering");
  expect(send).toHaveBeenCalledWith({
    type: "playback.position",
    payload: { videoId: video.id, positionSeconds: 4, status: "BUFFERING" },
  });
  send.mockClear();
  act(() => vi.advanceTimersByTime(4999));
  expect(send).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(1));
  expect(send).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText("Pause"));
  expect(send).toHaveBeenLastCalledWith({
    type: "playback.position",
    payload: { videoId: video.id, positionSeconds: 4, status: "PAUSED" },
  });
  expect(screen.queryByRole("status")).toBeNull();
});

test("only manual sync adopts the freshest host report, reconnect replaces independent playback", () => {
  const { media, props, rerender, pause } = setup();
  fireEvent.loadedMetadata(media);
  media.currentTime = 15;
  const updated: RoomSnapshot = {
    ...props.snapshot,
    participantPlaybacks: [
      {
        participantId: "host",
        timestamp: 10000,
        status: "PLAYING",
        positionSeconds: 2,
      },
    ],
  };
  rerender(<VideoPlayer {...props} snapshot={updated} />);
  expect(media.currentTime).toBe(15);
  fireEvent.click(screen.getByText("Sync with host"));
  expect(media.currentTime).toBe(2);
  rerender(<VideoPlayer {...props} connected={false} />);
  rerender(
    <VideoPlayer
      {...props}
      snapshot={{
        ...updated,
        playback: { status: "ENDED", positionSeconds: 60, updatedAt: 11000 },
      }}
    />,
  );
  expect(media.currentTime).toBe(0);
  expect(pause).toHaveBeenCalled();
});

test("unsupported playback exposes retry and disposes the previous engine", () => {
  const destroy = vi.fn();
  vi.mocked(attachVideo).mockImplementationOnce(
    (_media, _path, _token, failed) => {
      failed("Unsupported browser");
      return destroy;
    },
  );
  setup();
  expect(screen.getByText(/Unsupported browser/)).toBeTruthy();
  fireEvent.click(screen.getByText("Retry playback"));
  expect(destroy).toHaveBeenCalledTimes(1);
});

test("waits for HLS to expose a published target, without chasing subsequent growth", () => {
  const { media, props, rerender } = setup();
  Object.defineProperty(media, "duration", { configurable: true, value: 30 });
  fireEvent.loadedMetadata(media);
  rerender(
    <VideoPlayer
      {...props}
      snapshot={{
        ...props.snapshot,
        playback: { status: "PLAYING", positionSeconds: 54, updatedAt: 10000 },
      }}
    />,
  );
  expect(media.currentTime).toBe(30);
  Object.defineProperty(media, "duration", { value: 60 });
  fireEvent.durationChange(media);
  expect(media.currentTime).toBe(54);
  media.currentTime = 56;
  fireEvent.durationChange(media);
  expect(media.currentTime).toBe(56);
});

test("autoplay denial offers local play and an unexpected rejection offers initialization retry", async () => {
  const { media, play } = setup();
  play.mockRejectedValueOnce(new DOMException("blocked", "NotAllowedError"));
  await act(async () => {
    fireEvent.loadedMetadata(media);
  });
  expect(screen.getByText(/Autoplay was blocked/)).toBeTruthy();
  play.mockRejectedValueOnce("private details");
  await act(async () => {
    fireEvent.click(screen.getByText("Play"));
  });
  expect(screen.getByText("Retry playback")).toBeTruthy();
  expect(screen.queryByText(/private details/)).toBeNull();
});

test("host playback controls pause and explain why while reconnecting", () => {
  const { media, props, rerender, send } = setup();
  const hostSnapshot: RoomSnapshot = {
    ...props.snapshot,
    selfParticipantId: "host",
  };
  rerender(<VideoPlayer {...props} snapshot={hostSnapshot} connected={true} />);
  fireEvent.loadedMetadata(media);
  send.mockClear();
  rerender(
    <VideoPlayer {...props} snapshot={hostSnapshot} connected={false} />,
  );
  expect(
    screen.getByText("Reconnecting — playback controls are paused."),
  ).toBeTruthy();
  expect(
    (screen.getByRole("slider", { name: "Seek" }) as HTMLInputElement).disabled,
  ).toBe(true);
  fireEvent.click(screen.getByTitle(/^(Play|Pause)$/));
  expect(send).not.toHaveBeenCalled();
});

test("a stalled buffering state becomes an actionable playback error", () => {
  const { media } = setup();
  fireEvent.loadedMetadata(media);
  fireEvent.waiting(media);
  act(() => vi.advanceTimersByTime(20_000));
  expect(screen.getByText(/Video could not load in time/)).toBeTruthy();
  expect(screen.getByText("Retry playback")).toBeTruthy();
});

test("exposes readable slider values and keyboard shortcut help", () => {
  setup();
  const seek = screen.getByRole("slider", { name: "Seek" });
  expect(seek.getAttribute("aria-valuetext")).toBe("00:00 of 01:00");
  expect(document.querySelector("media-volume-range")).toBeTruthy();
  expect(screen.getByText("Keyboard shortcuts")).toBeTruthy();
  expect(screen.getByText(/Left\/Right arrows: seek 5 seconds/)).toBeTruthy();
});

test("host pause sends an authoritative command while a viewer pause stays local", () => {
  const viewer = setup();
  fireEvent.loadedMetadata(viewer.media);
  viewer.send.mockClear();
  fireEvent.click(screen.getByTitle("Pause"));
  expect(viewer.send).toHaveBeenCalledWith({
    type: "playback.position",
    payload: { videoId: video.id, positionSeconds: 4, status: "PAUSED" },
  });
  expect(viewer.send).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: "playback.pause" }),
  );
  cleanup();

  const host = setup();
  host.rerender(
    <VideoPlayer
      {...host.props}
      snapshot={{ ...host.props.snapshot, selfParticipantId: "host" }}
    />,
  );
  fireEvent.loadedMetadata(host.media);
  host.send.mockClear();
  fireEvent.click(screen.getByTitle("Pause"));
  expect(host.send).toHaveBeenCalledWith({
    type: "playback.pause",
    payload: { videoId: video.id, positionSeconds: 4 },
  });
});

test("subtitle failure stays local and idle controls hide during playback", () => {
  const { media, props, rerender } = setup();
  vi.mocked(attachCaptions).mockImplementation(
    (_media, _path, _token, failed) => {
      failed();
      return vi.fn();
    },
  );
  rerender(
    <VideoPlayer
      {...props}
      video={{ ...props.video, hasSubtitles: true }}
      snapshot={{
        ...props.snapshot,
        video: { ...props.video, hasSubtitles: true },
      }}
    />,
  );
  fireEvent.loadedMetadata(media);
  fireEvent.click(screen.getByTitle("Subtitles"));
  expect(
    screen.getByText("Subtitles unavailable. Toggle them to retry."),
  ).toBeTruthy();
  expect(screen.queryByText("Retry playback")).toBeNull();
  const player = media.closest(".video-player");
  act(() => vi.advanceTimersByTime(2_500));
  expect(player?.getAttribute("data-controls-idle")).toBe("true");
  fireEvent.pointerMove(player!);
  expect(player?.getAttribute("data-controls-idle")).toBe("false");
});

test("unmount disposes the media adapter and ignores later waiting events", () => {
  const destroy = vi.fn();
  vi.mocked(attachVideo).mockReturnValue(destroy);
  const { media, send, unmount } = setup();
  fireEvent.loadedMetadata(media);
  send.mockClear();
  unmount();
  expect(destroy).toHaveBeenCalledTimes(1);
  fireEvent.waiting(media);
  act(() => vi.advanceTimersByTime(5_000));
  expect(send).not.toHaveBeenCalled();
});

test("succession leaves independent playback alone and sync uses the successor's intent", () => {
  const { media, props, rerender, pause } = setup();
  fireEvent.loadedMetadata(media);
  media.currentTime = 19;
  rerender(
    <VideoPlayer
      {...props}
      snapshot={{
        ...props.snapshot,
        room: { ...props.snapshot.room, hostParticipantId: "successor" },
        participantPlaybacks: [
          {
            participantId: "successor",
            status: "PAUSED",
            positionSeconds: 12,
            timestamp: 9500,
          },
        ],
      }}
    />,
  );
  expect(media.currentTime).toBe(19);
  fireEvent.click(screen.getByText("Sync with host"));
  expect(media.currentTime).toBe(12);
  expect(pause).toHaveBeenCalled();
});

test("renders timed text as plain lines and clears it immediately on toggle", () => {
  const { props, rerender, media } = setup();
  const cleanupTrack = vi.fn();
  vi.mocked(attachCaptions).mockImplementationOnce(() => cleanupTrack);
  const subtitled = { ...video, hasSubtitles: true };
  rerender(
    <VideoPlayer
      {...props}
      video={subtitled}
      snapshot={{ ...props.snapshot, video: subtitled }}
    />,
  );
  fireEvent.loadedMetadata(media);
  const toggle = screen.getByTitle("Subtitles");
  fireEvent.click(toggle);
  const showText = vi.mocked(attachCaptions).mock.lastCall![4];
  act(() => showText("First line\n<b>Second line</b>"));
  const caption = screen.getByText(/First line/);
  expect(caption.textContent).toBe("First line\n<b>Second line</b>");
  expect(caption.children).toHaveLength(0);
  act(() => showText(""));
  expect(screen.queryByText(/First line/)).toBeNull();
  act(() => showText("Next cue"));
  fireEvent.click(toggle);
  expect(screen.queryByText("Next cue")).toBeNull();
  expect(cleanupTrack).toHaveBeenCalledOnce();
});
