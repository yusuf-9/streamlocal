import { Film } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import RoomConfirmation from "./RoomConfirmation";
import Button from "@/common/components/Button";
import type { PublicSettings } from "@/shared/config/settings";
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
    } catch {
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
        failed: () => {
          status("Upload interrupted. Retry or discard this video.");
          setRetry(true);
        },
      });
      setStarting(true);
      setSource(null);
      job.current.resume();
    } catch (error: unknown) {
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
    const [reply] = await send({
      type: "upload.discard",
      payload: { videoId: video.id },
    });
    if (!reply) status("Discard not confirmed. Try again.");
  }
  const streams = source ? classifyStreams(parseProbeLog(source.lines)) : [];
  return (
    <div
      className="upload-panel"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const file = e.dataTransfer.files[0];
        if (host && connected && !video && !starting && file)
          void inspect(file);
      }}
    >
      {video && upload ? (
        <>
          <div className="upload-media-heading">
            <span className="upload-media-icon">
              <Film size={20} aria-hidden="true" />
            </span>
            <div>
              <strong>{video.filename}</strong>
              <p>{upload.status[0] + upload.status.slice(1).toLowerCase()}</p>
            </div>
          </div>
          <progress
            aria-label="Video upload"
            value={upload.totalSegments ? upload.uploadedSegments : undefined}
            max={upload.totalSegments ?? 1}
          />
          <p className="upload-progress-label">
            {Math.floor(video.availableDurationSeconds)} of{" "}
            {Math.ceil(video.durationSeconds)} seconds available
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
      ) : (
        <p>Waiting for video</p>
      )}
      {host && !ended && (
        <>
          {!video && !starting && (
            <>
              <label>
                Choose video or drop a file here{" "}
                <input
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
                  <strong>{source.file.name}</strong>
                  <p>
                    {source.file.size.toLocaleString()} bytes ·{" "}
                    {source.lines.join("\n").match(/Duration: ([\d:.]+)/)?.[1]}
                  </p>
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
                  <p>
                    Confirm your tracks before processing. A completed video
                    cannot be replaced.
                  </p>
                  <Button disabled={!connected} onClick={start}>
                    Start upload
                  </Button>
                </>
              )}
            </>
          )}
          {(source || starting) && (
            <p>
              Keep this tab open and in the foreground. Refreshing prevents
              recovery.
            </p>
          )}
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
              <Button onClick={() => setConfirm(true)} disabled={!connected}>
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
          {message && <p role="status">{message}</p>}
        </>
      )}
    </div>
  );
}
