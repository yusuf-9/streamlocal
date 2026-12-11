import { useId } from "react";
import useRoomVideo from "../../hooks/use-room-video";
import "./video-stage.css";

type Props = {
  roomId: string;
};

/** Shared video surface: centered upload flow, then the native video player. */
export default function VideoStage({ roomId }: Props) {
  const video = useRoomVideo(roomId);
  const pickerId = useId();
  const current = video.video;
  const playerVisible =
    current !== null &&
    current.uploadedThroughSeconds > 0 &&
    current.playback.status !== "idle";
  const preparedFraction =
    current && current.durationSeconds > 0
      ? Math.min(1, current.uploadedThroughSeconds / current.durationSeconds)
      : 0;

  return (
    <div className="video-stage">
      {playerVisible ? (
        <>
          <div className="video-player-frame">
            <video
              ref={video.mediaRef}
              className="room-video"
              controls={video.isHost}
              playsInline
              preload="auto"
              onWaiting={video.handleWaiting}
              onStalled={video.handleWaiting}
              onPlaying={video.handlePlaying}
              onPlay={video.handlePlay}
              onPause={video.handlePause}
              onSeeked={video.handleSeeked}
              onEnded={video.handlePause}
            >
              {video.captionsSrc && (
                <track
                  ref={video.trackRef}
                  kind="subtitles"
                  src={video.captionsSrc}
                  label="Subtitles"
                />
              )}
            </video>
            {video.captionsSrc && (
              <button
                type="button"
                className={
                  video.subtitleVisible ? "video-cc is-active" : "video-cc"
                }
                aria-label="Toggle subtitles"
                aria-pressed={video.subtitleVisible}
                onClick={video.toggleSubtitles}
              >
                CC
              </button>
            )}
          </div>

          <div className="video-player-meta" aria-live="polite">
            {current && (
              <div className="video-available">
                <span>
                  {formatDuration(current.uploadedThroughSeconds)} of{" "}
                  {formatDuration(current.durationSeconds)} available
                </span>
                <span>
                  {current.status === "complete"
                    ? "Fully uploaded"
                    : `${current.uploadedSegments}/${current.segmentCount} segments`}
                </span>
              </div>
            )}
            {current && current.status === "uploading" && (
              <Progress value={preparedFraction} compact />
            )}
            {video.upload.phase === "uploading" && (
              <p className="video-muted">
                Uploading {video.upload.currentFile} ·{" "}
                {formatRate(video.upload.bytesPerSecond)}
                {video.upload.retries > 0
                  ? ` · ${video.upload.retries} retries`
                  : ""}
              </p>
            )}
            <PlayerNotices video={video} />
            {video.isHost && video.upload.phase !== "uploading" && (
              <FilePickerButton
                pickerId={pickerId}
                label="Replace video"
                tone="quiet"
                onFile={(file) => void video.selectFile(file)}
              />
            )}
          </div>
        </>
      ) : (
        <div className="video-setup">
          <div className="video-setup-card">
            <SetupContent video={video} pickerId={pickerId} />
          </div>
        </div>
      )}
    </div>
  );
}

function SetupContent({
  video,
  pickerId,
}: {
  video: ReturnType<typeof useRoomVideo>;
  pickerId: string;
}) {
  const current = video.video;
  const preparedFraction =
    current && current.durationSeconds > 0
      ? Math.min(1, current.uploadedThroughSeconds / current.durationSeconds)
      : 0;

  if (!video.isHost) {
    if (current && (current.status === "uploading" || !playerVisible(video))) {
      return (
        <>
          <p className="video-eyebrow">Shared watch party</p>
          <h2>The host is preparing a video</h2>
          <p className="video-lead">{current.originalName}</p>
          <Progress value={preparedFraction} />
          <p className="video-muted">
            {formatDuration(current.uploadedThroughSeconds)} of{" "}
            {formatDuration(current.durationSeconds)} ready
          </p>
        </>
      );
    }
    return (
      <>
        <p className="video-eyebrow">Shared watch party</p>
        <h2>Waiting for the host</h2>
        <p className="video-lead">
          The host hasn’t uploaded a video yet. It will appear here as soon as
          playback starts.
        </p>
      </>
    );
  }

  switch (video.upload.phase) {
    case "selecting":
      return <TrackPicker video={video} />;
    case "loading":
      return (
        <>
          <h2>Loading the video engine</h2>
          <p className="video-lead">
            The first upload downloads FFmpeg once. Hang tight.
          </p>
          <Progress value={0} indeterminate />
        </>
      );
    case "probing":
      return (
        <>
          <h2>Reading the video tracks</h2>
          <p className="video-lead">{video.upload.fileName}</p>
          <Progress value={0} indeterminate />
        </>
      );
    case "segmenting":
      return (
        <>
          <h2>Preparing your video</h2>
          <p className="video-lead">{video.upload.fileName}</p>
          <Progress value={video.upload.segmentProgress} />
          <p className="video-muted">
            {Math.round(video.upload.segmentProgress * 100)}% processed
          </p>
        </>
      );
    case "uploading":
      return (
        <>
          <h2>Uploading your video</h2>
          <p className="video-lead">{video.upload.fileName}</p>
          <Progress value={preparedFraction} />
          <p className="video-muted">
            {formatDuration(current?.uploadedThroughSeconds ?? 0)} of{" "}
            {formatDuration(current?.durationSeconds ?? 0)} ready
            {video.upload.currentFile ? ` · ${video.upload.currentFile}` : ""}
          </p>
          <p className="video-muted">
            {formatRate(video.upload.bytesPerSecond)}
            {video.upload.retries > 0
              ? ` · ${video.upload.retries} retries`
              : ""}
          </p>
          {video.uploadSlow && (
            <p className="video-warning">
              Upload speed is below the media bitrate. Playback may wait for
              more segments.
            </p>
          )}
        </>
      );
    case "failed":
      return (
        <>
          <h2>That video could not start</h2>
          <p className="video-error">{video.upload.failure?.message}</p>
          <div className="video-setup-actions">
            {video.upload.canRetry && (
              <button
                type="button"
                className="primary-button"
                onClick={video.retryUpload}
              >
                Retry upload
              </button>
            )}
            <FilePickerButton
              pickerId={pickerId}
              label="Choose another video"
              tone="secondary"
              onFile={(file) => void video.selectFile(file)}
            />
          </div>
        </>
      );
    case "complete":
      return (
        <>
          <h2>Starting the room player</h2>
          <Progress value={1} />
        </>
      );
    default:
      if (
        current?.status === "uploading" ||
        (current && !playerVisible(video))
      ) {
        return (
          <>
            <h2>Uploading your video</h2>
            <p className="video-lead">{current.originalName}</p>
            <Progress value={preparedFraction} />
            <p className="video-muted">
              {formatDuration(current.uploadedThroughSeconds)} of{" "}
              {formatDuration(current.durationSeconds)} ready
            </p>
          </>
        );
      }
      return (
        <>
          <p className="video-eyebrow">Shared watch party</p>
          <h2>Get started</h2>
          <p className="video-lead">
            Upload the video you want to watch together. Everyone in the room
            will watch the same stream.
          </p>
          {video.configAvailable ? (
            <FilePickerButton
              pickerId={pickerId}
              label="Upload a video"
              tone="primary"
              onFile={(file) => void video.selectFile(file)}
            />
          ) : (
            <p className="video-warning">
              Upload limits are unavailable. Try reloading the room.
            </p>
          )}
        </>
      );
  }
}

function playerVisible(video: ReturnType<typeof useRoomVideo>): boolean {
  const current = video.video;
  return (
    current !== null &&
    current.uploadedThroughSeconds > 0 &&
    current.playback.status !== "idle"
  );
}

function PlayerNotices({ video }: { video: ReturnType<typeof useRoomVideo> }) {
  return (
    <>
      {video.hostDisconnectedSeconds !== null && (
        <p className="video-warning">
          Host reconnecting · {formatClock(video.hostDisconnectedSeconds)}
        </p>
      )}
      {video.playerMessage && (
        <p className="video-warning">{video.playerMessage}</p>
      )}
      {video.videoError && <p className="video-error">{video.videoError}</p>}
      {video.video?.playback.status === "waiting-for-upload" && (
        <p className="video-warning">
          Waiting for more of the video to upload.
        </p>
      )}
      {video.isHost && video.bufferingNames.length > 0 && (
        <p className="video-muted">
          Buffering for {video.bufferingNames.join(", ")}. The room keeps
          playing.
        </p>
      )}
    </>
  );
}

function FilePickerButton({
  pickerId,
  label,
  tone,
  onFile,
}: {
  pickerId: string;
  label: string;
  tone: "primary" | "secondary" | "quiet";
  onFile: (file: File) => void;
}) {
  const className =
    tone === "primary"
      ? "primary-button video-choose is-primary"
      : tone === "secondary"
        ? "secondary-button video-choose"
        : "video-choose is-quiet";
  return (
    <label className={className} htmlFor={pickerId}>
      {label}
      <input
        id={pickerId}
        className="sr-only"
        type="file"
        accept="video/mp4,video/quicktime,video/webm,.mp4,.m4v,.mov,.mkv,.webm"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) onFile(file);
        }}
      />
    </label>
  );
}

function TrackPicker({ video }: { video: ReturnType<typeof useRoomVideo> }) {
  const unavailable = video.upload.streams.filter(
    (stream) => stream.kind === "subtitle" && !stream.selectable,
  );
  return (
    <div className="video-track-picker">
      <p className="video-eyebrow">Almost there</p>
      <h2>Choose what to play</h2>
      <p className="video-lead">
        Pick one video track, one audio track, and optional subtitles.
      </p>
      <label>
        Video
        <select
          value={video.upload.selectedVideo ?? ""}
          onChange={(event) =>
            video.setSelection("selectedVideo", Number(event.target.value))
          }
        >
          {video.upload.streams
            .filter((stream) => stream.kind === "video" && stream.selectable)
            .map((stream) => (
              <option key={stream.index} value={stream.index}>
                Video {stream.index}: {stream.info}
              </option>
            ))}
        </select>
      </label>
      <label>
        Audio
        <select
          value={video.upload.selectedAudio ?? ""}
          onChange={(event) =>
            video.setSelection("selectedAudio", Number(event.target.value))
          }
        >
          {video.upload.streams
            .filter((stream) => stream.kind === "audio" && stream.selectable)
            .map((stream) => (
              <option key={stream.index} value={stream.index}>
                Audio {stream.index}: {stream.info}
              </option>
            ))}
        </select>
      </label>
      <label>
        Subtitles
        <select
          value={video.upload.selectedSubtitle ?? ""}
          onChange={(event) =>
            video.setSelection(
              "selectedSubtitle",
              event.target.value ? Number(event.target.value) : null,
            )
          }
        >
          <option value="">No subtitles</option>
          {video.upload.streams
            .filter((stream) => stream.kind === "subtitle" && stream.selectable)
            .map((stream) => (
              <option key={stream.index} value={stream.index}>
                Subtitle {stream.index}: {stream.info}
              </option>
            ))}
        </select>
      </label>
      {unavailable.map((stream) => (
        <p className="video-warning" key={stream.index}>
          Subtitle {stream.index}: {stream.unavailableReason}
        </p>
      ))}
      <div className="video-setup-actions">
        <button
          type="button"
          className="primary-button"
          onClick={() => void video.startUpload()}
          disabled={
            video.upload.selectedVideo === null ||
            video.upload.selectedAudio === null
          }
        >
          Start processing and upload
        </button>
        <button
          type="button"
          className="secondary-button"
          onClick={video.resetSelection}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

function Progress({
  value,
  compact = false,
  indeterminate = false,
}: {
  value: number;
  compact?: boolean;
  indeterminate?: boolean;
}) {
  const percent = Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <div
      className={[
        "video-progress-bar",
        compact ? "is-compact" : "",
        indeterminate ? "is-indeterminate" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={indeterminate ? undefined : percent}
    >
      <span style={indeterminate ? undefined : { width: `${percent}%` }} />
    </div>
  );
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0:00";
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(whole % 60).padStart(2, "0")}`;
  }
  return `${minutes}:${String(whole % 60).padStart(2, "0")}`;
}

function formatClock(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
}

function formatRate(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return "0 B/s";
  if (bytesPerSecond >= 1_000_000)
    return `${(bytesPerSecond / 1_000_000).toFixed(1)} MB/s`;
  if (bytesPerSecond >= 1_000)
    return `${(bytesPerSecond / 1_000).toFixed(1)} KB/s`;
  return `${Math.round(bytesPerSecond)} B/s`;
}
