import { Film, LoaderCircle, Upload } from "lucide-react";
import { useEffect, useState } from "react";
import RoomConfirmation from "./RoomConfirmation";
import Button from "@/common/components/Button";
import type { PublicSettings } from "@/shared/config/settings";
import { videoTime } from "@/shared/media/playback";
import type { RoomConnection } from "../services/room-connection";
import { useRoomStore } from "../contexts/store.context";
import { useVideoUpload } from "../hooks/use-video-upload";

interface Props {
  connected: boolean;
  settings: PublicSettings;
  send: RoomConnection["sendUpload"];
}

/**
 * Renders the host upload card. VideoUploadController owns inspection,
 * selection, the active job, start, retry, discard and cancellation. This
 * component keeps the picker, drop target, discard confirmation and status
 * presentation.
 */
export default function VideoUpload({ connected, settings, send }: Props) {
  const snapshot = useRoomStore((s) => s.snapshot);
  const uploadSession = useVideoUpload(connected, settings, send);
  const { source, inspectionStage, message, retry, starting } =
    uploadSession.view;
  const [confirm, setConfirm] = useState(false);
  const host = snapshot?.selfParticipantId === snapshot?.room.hostParticipantId;
  const video = snapshot?.video;
  const upload = snapshot?.upload;
  const threshold = settings.initialBufferSeconds;
  const startHint =
    video && video.durationSeconds <= threshold
      ? "Playback starts for everyone when this short video finishes uploading."
      : threshold === 60
        ? "Playback starts for everyone once the first minute is uploaded."
        : "Playback starts for everyone after " +
          threshold +
          " seconds of video have uploaded.";
  const ended =
    upload?.status === "COMPLETED" || upload?.status === "DISCARDING";
  const canChooseFile = host && connected && !video && !starting;

  // Confirmation is local UI. Close it when the host can no longer discard.
  useEffect(() => {
    if (!host || ended || !video) setConfirm(false);
  }, [ended, host, video]);

  return (
    <div
      className="upload-stage"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const file = e.dataTransfer.files[0];
        if (canChooseFile && file) uploadSession.inspect(file);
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
                <p>
                  {video.width} × {video.height} · {video.frameRate} fps ·{" "}
                  {(video.fileSizeBytes / 1048576).toFixed(1)} MiB
                </p>
                <p className="upload-phase" role="status">
                  {upload.status === "PROCESSING" && !retry && (
                    <LoaderCircle
                      aria-hidden="true"
                      size={16}
                      className="media-spinner"
                    />
                  )}
                  {upload.status === "PROCESSING"
                    ? retry
                      ? "Processing paused"
                      : host && message
                        ? message
                        : "Segmenting video…"
                    : upload.status[0] + upload.status.slice(1).toLowerCase()}
                </p>
              </div>
            </div>
            <progress
              aria-label="Video upload"
              value={upload.uploadedSegments}
              max={upload.totalSegments || 1}
            />
            <p className="upload-progress-label">
              {videoTime(video.availableDurationSeconds)} of{" "}
              {videoTime(video.durationSeconds)} available
            </p>
            {snapshot.playback.status === "IDLE" && !ended && (
              <p className="upload-note">{startHint}</p>
            )}
            <details className="upload-details">
              <summary>Technical details</summary>
              <p>
                HLS · fragmented MP4 · stream copy ·{" "}
                {settings.segmentDurationSeconds}s target segments
              </p>
              <p>
                Video codec · {video.videoCodec} · Audio codec ·{" "}
                {video.audioCodec ?? "None"} · Subtitles ·{" "}
                {video.hasSubtitles ? "WebVTT" : "None"}
              </p>
              <p>
                Average source bitrate ·{" "}
                {(
                  (video.fileSizeBytes * 8) /
                  video.durationSeconds /
                  1e6
                ).toFixed(2)}{" "}
                Mbps
              </p>
              <p>
                Published segments · {upload.uploadedSegments}{" "}
                {upload.totalSegments ? "of " + upload.totalSegments : ""}
              </p>
            </details>
          </>
        ) : inspectionStage ? (
          <div role="status" className="upload-phase">
            <LoaderCircle
              size={20}
              className="media-spinner"
              aria-hidden="true"
            />
            {inspectionStage}…
          </div>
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
              <h3>{starting ? "Starting upload…" : "Choose tracks"}</h3>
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
                      if (file) uploadSession.inspect(file);
                    }}
                  />
                </label>
                {source && (
                  <>
                    <div className="upload-source">
                      <strong>{source.fileName}</strong>
                      <p>
                        {source.fileSizeBytes.toLocaleString()} bytes ·{" "}
                        {source.duration}
                      </p>
                    </div>
                    <div className="upload-tracks">
                      {(["video", "audio", "subtitle"] as const).map((kind) => {
                        const tracks = source.streams.filter(
                          (stream) => stream.kind === kind,
                        );
                        return tracks.length ? (
                          <label key={kind}>
                            {kind} track
                            <select
                              value={source.selection[kind] ?? ""}
                              onChange={(e) =>
                                uploadSession.selectTrack(
                                  kind,
                                  e.target.value === ""
                                    ? null
                                    : Number(e.target.value),
                                )
                              }
                            >
                              {kind === "subtitle" && (
                                <option value="">None</option>
                              )}
                              {tracks.map((stream) => (
                                <option
                                  key={stream.index}
                                  value={stream.index}
                                  disabled={!stream.selectable}
                                >
                                  {stream.index + 1} · {stream.info}{" "}
                                  {stream.unavailableReason}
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
                    <p>
                      {startHint} Shorter videos start when the upload finishes.
                    </p>
                    <Button
                      className="button-primary"
                      disabled={!connected}
                      onClick={uploadSession.start}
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
                <Button disabled={!connected} onClick={uploadSession.retry}>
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
                      confirm={() => {
                        setConfirm(false);
                        uploadSession.discard();
                      }}
                    />
                  )}
                </>
              )}
            </div>

            {message && (upload?.status !== "PROCESSING" || retry) && (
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
