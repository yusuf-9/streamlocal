import { Film, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import RoomConfirmation from "./RoomConfirmation";
import Button from "@/common/components/Button";
import type { PublicSettings } from "@/shared/config/settings";
import { ERROR_MESSAGES } from "@/shared/contracts/http";
import { videoTime } from "@/shared/media/playback";
import type { RoomConnection } from "../services/room-connection";
import { useRoomStore, useRoomStoreApi } from "../contexts/store.context";
import FfmpegProcessor from "../services/ffmpeg-processor";
import {
  acceptFileSize,
  parseProbeLog,
  classifyStreams,
  mediaSelectionError,
  uploadMetadata,
  type TrackSelection,
} from "../services/media-selection";
import { UploadSession } from "../services/upload-session";

interface Props {
  connected: boolean;
  settings: PublicSettings;
  send: RoomConnection["sendUpload"];
}
interface Source {
  file: File;
  lines: string[];
  selection: TrackSelection;
}

/**
 * Keeps the source and worker handles out of room state. Other participants
 * receive only the server's metadata and published progress.
 */
export default function VideoUpload({ connected, settings, send }: Props) {
  const store = useRoomStoreApi();
  const snapshot = useRoomStore((s) => s.snapshot);
  const processor = useRef<FfmpegProcessor | null>(null);
  const job = useRef<UploadSession | null>(null);
  const [source, setSource] = useState<Source | null>(null);
  const [message, status] = useState("");
  const [retry, setRetry] = useState(false);
  const [starting, setStarting] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const host = snapshot?.selfParticipantId === snapshot?.room.hostParticipantId;
  const video = snapshot?.video;
  const upload = snapshot?.upload;
  const ended =
    upload?.status === "COMPLETED" || upload?.status === "DISCARDING";
  useEffect(
    () => () => {
      processor.current?.terminate();
      job.current?.dispose();
    },
    [],
  );
  useEffect(() => {
    if (!host || ended) {
      job.current?.dispose();
      job.current = null;
      processor.current?.terminate();
      setSource(null);
      setStarting(false);
      setRetry(false);
      setConfirm(false);
      status("");
    } else job.current?.connection(connected);
  }, [connected, host, ended]);
  async function inspect(file: File) {
    processor.current?.terminate();
    processor.current = null;
    setSource(null);
    const accepted = acceptFileSize(file.size, settings.maxUploadBytes);
    if (!accepted.ok) {
      status(accepted.message);
      return;
    }
    const worker = (processor.current = new FfmpegProcessor());
    status("Checking tracks…");
    try {
      await worker.load();
      const lines = await worker.probe(file);
      if (processor.current !== worker) return;
      const streams = classifyStreams(parseProbeLog(lines));
      const error = mediaSelectionError(streams);
      if (error) {
        status(error);
        return;
      }
      const first = (kind: string) =>
        streams.find((s) => s.kind === kind && s.selectable)?.index ?? null;
      setSource({
        file,
        lines,
        selection: {
          video: first("video") ?? 0,
          audio: first("audio"),
          subtitle: null,
        },
      });
      status("");
    } catch (error: unknown) {
      if (error instanceof DOMException)
        console.warn("Video inspection failed.", error.name);
      else if (error instanceof Error)
        console.warn("Video inspection failed.", error.name || "Error");
      else console.error("Video inspection failed with an unexpected value.");
      if (processor.current === worker)
        status(
          "Could not inspect this file. Select it again to retry or choose another file.",
        );
    } finally {
      worker.terminate();
    }
  }
  function start() {
    if (!source || job.current) return;
    try {
      const start = uploadMetadata(source.file, source.lines, source.selection);
      job.current = new UploadSession({
        file: source.file,
        start,
        settings,
        send,
        snapshot: () => store.getState().snapshot,
        status,
        failed: (message) => {
          status(message);
          setRetry(true);
        },
      });
      setStarting(true);
      setSource(null);
      job.current.resume();
    } catch (error: unknown) {
      if (error instanceof Error)
        console.warn("Video upload could not start.", error.name || "Error");
      else
        console.error("Video upload could not start with an unexpected value.");
      status(
        error instanceof Error ? error.message : "Choose a supported file.",
      );
    }
  }
  async function discard() {
    if (!video) return;
    job.current?.dispose();
    setRetry(false);
    setConfirm(false);
    const [reply, error] = await send({
      type: "upload.discard",
      payload: { videoId: video.id },
    });
    if (!reply) {
      if (error) {
        console.warn("Video discard failed.", error);
        status(`Could not discard video. ${ERROR_MESSAGES[error]}`);
      } else status("Discard not confirmed. Try again.");
    }
  }
  const streams = source ? classifyStreams(parseProbeLog(source.lines)) : [];
  return (
    <div
      className="upload-stage"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const file = e.dataTransfer.files[0];
        if (host && connected && !video && !starting && file)
          void inspect(file);
      }}
    >
      <section
        className="upload-panel"
        aria-label={video ? "Video upload status" : "Video selection"}
      >
        {video && upload ? (
          <>
            <div className="upload-media-heading">
              <span className="upload-media-icon" aria-hidden="true">
                <Film size={20} />
              </span>
              <div>
                <strong>{video.filename}</strong>
                <p>{upload.status[0] + upload.status.slice(1).toLowerCase()}</p>
                {snapshot?.playback.status === "IDLE" && !host && (
                  <p>
                    Playback starts as soon as enough video is available. The
                    host’s file is stream-copied without re-encoding, so you see
                    it without any quality loss.
                  </p>
                )}
              </div>
            </div>
            <progress
              aria-label="Video upload"
              value={upload.totalSegments ? upload.uploadedSegments : undefined}
              max={upload.totalSegments ?? 1}
            />
            <p className="upload-progress-label">
              {videoTime(video.availableDurationSeconds)} of{" "}
              {videoTime(video.durationSeconds)} available
            </p>
            <details className="upload-details">
              <summary>Technical details</summary>
              <p>
                {video.width} × {video.height} · {video.videoCodec} ·{" "}
                {video.audioCodec ?? "Silent"} ·{" "}
                {video.fileSizeBytes.toLocaleString()} bytes
              </p>
            </details>
          </>
        ) : !source && !starting ? (
          <div
            className={`upload-intro ${
              host ? "upload-intro-host" : "upload-intro-guest"
            }`}
          >
            <span
              className="upload-media-icon upload-intro-icon"
              aria-hidden="true"
            >
              {host ? <Upload size={26} /> : <Film size={26} />}
            </span>
            <p className="upload-eyebrow">
              {host ? "Start the watch party" : "Video player"}
            </p>
            <h3 className="upload-intro-title">
              {host
                ? "Upload a video to stream"
                : "Waiting for the host’s video"}
            </h3>
            <p className="upload-intro-lead">
              {host
                ? "Upload a video file from your device to stream it here."
                : "The host has not chosen a file to stream yet."}
            </p>
            <p className="upload-intro-support">
              {host
                ? "MP4, MOV, MKV or WebM — copied without re-encoding, with no quality loss."
                : "The host’s video plays here without re-encoding, so you’ll see it with no quality loss."}
            </p>
          </div>
        ) : (
          <div className="upload-media-heading">
            <span className="upload-media-icon" aria-hidden="true">
              {starting ? <Film size={20} /> : <Upload size={20} />}
            </span>
            <div>
              <h3>{starting ? "Preparing video" : "Add a video"}</h3>
            </div>
          </div>
        )}
        {host && !ended && (
          <>
            {!video && !starting && (
              <>
                <label className="upload-file">
                  <span>
                    <strong>Choose video</strong> or drop a file here
                  </span>
                  <input
                    className="sr-only"
                    type="file"
                    accept=".mp4,.mov,.mkv,.webm"
                    disabled={!connected}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (file) void inspect(file);
                    }}
                  />
                </label>
                {source && (
                  <>
                    <div className="upload-source">
                      <strong>{source.file.name}</strong>
                      <p>
                        {source.file.size.toLocaleString()} bytes ·{" "}
                        {
                          source.lines
                            .join("\n")
                            .match(/Duration: ([\d:.]+)/)?.[1]
                        }
                      </p>
                    </div>
                    <div className="upload-tracks">
                      {(["video", "audio", "subtitle"] as const).map((kind) => {
                        const tracks = streams.filter((s) => s.kind === kind);
                        return tracks.length ? (
                          <label key={kind}>
                            {kind} track
                            <select
                              value={source.selection[kind] ?? ""}
                              onChange={(e) =>
                                setSource({
                                  ...source,
                                  selection: {
                                    ...source.selection,
                                    [kind]:
                                      e.target.value === ""
                                        ? null
                                        : Number(e.target.value),
                                  },
                                })
                              }
                            >
                              {kind === "subtitle" && (
                                <option value="">None</option>
                              )}
                              {tracks.map((s) => (
                                <option
                                  key={s.index}
                                  value={s.index}
                                  disabled={!s.selectable}
                                >
                                  {s.index + 1} · {s.info} {s.unavailableReason}
                                </option>
                              ))}
                            </select>
                          </label>
                        ) : null;
                      })}
                    </div>
                    <p>
                      Stream-copy keeps the selected tracks’ original quality.
                      Confirm your tracks before starting; a completed video
                      cannot be replaced.
                    </p>
                    <Button
                      className="button-primary"
                      disabled={!connected}
                      onClick={start}
                    >
                      Start upload
                    </Button>
                  </>
                )}
              </>
            )}
            {(source || starting) && (
              <p className="upload-note">
                Keep this tab open and in the foreground during upload. If you
                refresh or close the tab, the upload can’t resume.
              </p>
            )}
            <div className="room-actions upload-actions">
              {retry && (
                <Button
                  disabled={!connected}
                  onClick={() => {
                    setRetry(false);
                    job.current?.resume();
                  }}
                >
                  Retry upload
                </Button>
              )}
              {video && (
                <>
                  <Button
                    onClick={() => setConfirm(true)}
                    disabled={!connected}
                  >
                    Discard upload
                  </Button>
                  {confirm && (
                    <RoomConfirmation
                      action="discard"
                      pending={!connected}
                      cancel={() => setConfirm(false)}
                      confirm={() => void discard()}
                    />
                  )}
                </>
              )}
            </div>
            {message && (
              <p className="upload-note" role="status">
                {message}
              </p>
            )}
          </>
        )}
      </section>
    </div>
  );
}
