import { useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  LoaderCircle,
  Play,
  Upload,
} from "lucide-react";
import Button from "@/common/components/Button";
import type { RoomSnapshot } from "@/shared/contracts/domain";
import type { PublicSettings } from "@/shared/config/settings";
import { videoTime } from "@/shared/media/playback";
import type { useVideoUpload } from "../hooks/use-video-upload";
import { fileSize, startHint } from "../upload-format";
import RoomConfirmation from "./RoomConfirmation";
import { FileSummary, TechnicalDetails } from "./UploadInfo";

interface Props {
  video: NonNullable<RoomSnapshot["video"]>;
  upload: NonNullable<RoomSnapshot["upload"]>;
  session: ReturnType<typeof useVideoUpload>;
  settings: PublicSettings;
  host: boolean;
  playing: boolean;
  connected: boolean;
}

/**
 * Keep transfer completion separate from published duration. Only a contiguous
 * playlist can advance the playback countdown for the room.
 */
export default function UploadProgress({
  video,
  upload,
  session,
  settings,
  host,
  playing,
  connected,
}: Props) {
  const [expanded, setExpanded] = useState(false);
  const [confirm, setConfirm] = useState<"discard" | "cancelProcessing" | null>(
    null,
  );
  const { message, stats, ratio, retry, starting, cancelling } = session.view;
  const complete = upload.status === "COMPLETED";
  const removing = upload.status === "DISCARDING";
  const preparing = !upload.totalSegments && !complete;
  const interrupted = upload.status === "INTERRUPTED" || retry;
  const canStop = host && !complete && !removing;
  const action = preparing ? "cancelProcessing" : "discard";
  const threshold = settings.initialBufferSeconds;
  const target = Math.min(threshold, video.durationSeconds);
  const ready = Math.min(target, video.availableDurationSeconds);
  const failed = retry || (cancelling && !!message);
  const paused = interrupted && (!starting || retry || !connected);
  const moving = connected && !paused && !removing && !cancelling;
  const progress = preparing
    ? host
      ? ratio
      : undefined
    : stats?.total
      ? stats.sent / stats.total
      : upload.uploadedSegments / (upload.totalSegments || 1);
  const speed =
    moving && !preparing && stats && stats.sent < stats.total
      ? stats.bytesPerSecond
      : undefined;
  const compact = playing || complete;
  const showDetails = !compact || expanded;
  function status() {
    if (complete) return "Uploaded";
    if (removing || cancelling)
      return failed
        ? "Removal interrupted"
        : preparing
          ? "Cancelling processing…"
          : "Removing video…";
    if (!connected) return "Reconnecting…";
    if (paused)
      return preparing ? "Processing interrupted" : "Upload interrupted";
    if (preparing)
      return host
        ? message || "Preparing video…"
        : "The host is preparing the video";
    if (progress === 1) return "Finishing upload…";
    return "Uploading";
  }
  const controls = canStop && (
    <div className="upload-actions">
      {retry && (
        <Button
          className="button-primary"
          disabled={!connected}
          onClick={session.retry}
        >
          {preparing ? "Retry processing" : "Retry upload"}
        </Button>
      )}
      <Button
        className="button-danger"
        disabled={!connected || (cancelling && !message)}
        onClick={() => setConfirm(action)}
      >
        {preparing ? "Cancel processing" : "Discard upload"}
      </Button>
      {confirm === action && (
        <RoomConfirmation
          action={action}
          pending={!connected}
          cancel={() => setConfirm(null)}
          confirm={() => {
            setConfirm(null);
            session.discard();
          }}
        />
      )}
    </div>
  );
  if (removing)
    return (
      <div className="upload-removal" role="status">
        <div className="upload-phase">
          <LoaderCircle
            className="media-spinner"
            size={18}
            aria-hidden="true"
          />
          <span>{status()}</span>
        </div>
        {!preparing && (
          <p>
            The upload has stopped. Cleanup can take several minutes while
            upload links expire.{" "}
            {host
              ? "You can choose another video here when cleanup finishes."
              : "The host can choose another video once cleanup finishes."}
          </p>
        )}
      </div>
    );
  return (
    <div className={compact ? "upload-strip" : "upload-work"}>
      {!compact && (
        <>
          <h3>
            {preparing
              ? host
                ? "Preparing your video"
                : "Preparing video"
              : host
                ? "Uploading video"
                : "Preparing playback"}
          </h3>
          <FileSummary video={video} />
        </>
      )}
      <div className="upload-line">
        {complete && <FileSummary video={video} />}
        <div className="upload-phase" role="status">
          {complete ? (
            <CheckCircle2 size={18} aria-hidden="true" />
          ) : preparing && moving ? (
            <LoaderCircle
              size={17}
              className="media-spinner"
              aria-hidden="true"
            />
          ) : (
            <Upload size={17} aria-hidden="true" />
          )}
          <span>{status()}</span>
          {progress !== undefined && !complete && (
            <strong>{Math.floor(progress * 100)}%</strong>
          )}
        </div>
        {compact && speed && <small>{fileSize(speed)}/s</small>}
        {compact && controls}
        {compact && (
          <Button
            className="button-ghost upload-expand"
            aria-label="Video information"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            <ChevronDown size={18} />
          </Button>
        )}
      </div>
      {!complete && (
        <progress
          aria-label={preparing ? "Video processing" : "Video upload"}
          max={1}
          value={progress}
        />
      )}
      {failed && host && (
        <p role="alert" className="upload-error">
          {message}
        </p>
      )}
      {!host && paused && <p>Waiting for the host to resume.</p>}
      {showDetails && (
        <>
          {compact && !complete && (
            <div className="upload-overview">
              <FileSummary video={video} />
              <dl className="upload-stats">
                {host && stats && (
                  <div>
                    <dt>Uploaded</dt>
                    <dd>
                      {fileSize(stats.sent)} of {fileSize(stats.total)}
                    </dd>
                  </div>
                )}
                {speed && stats && (
                  <div>
                    <dt>Time left</dt>
                    <dd>
                      ~
                      {videoTime(Math.ceil((stats.total - stats.sent) / speed))}
                    </dd>
                  </div>
                )}
                <div>
                  <dt>Playable</dt>
                  <dd>
                    {videoTime(video.availableDurationSeconds)} of{" "}
                    {videoTime(video.durationSeconds)}
                  </dd>
                </div>
              </dl>
              {host && <p>Keep this tab open until the upload finishes.</p>}
            </div>
          )}
          {!compact && !complete && (
            <div className="upload-metrics">
              {preparing && host && (
                <span>Tracks are copied without re-encoding.</span>
              )}
              {!host && (
                <span>
                  {videoTime(video.availableDurationSeconds)} of{" "}
                  {videoTime(video.durationSeconds)} available
                </span>
              )}
              {!preparing && host && stats && (
                <span>
                  {fileSize(stats.sent)} of {fileSize(stats.total)}
                </span>
              )}
              {speed && stats && (
                <span>
                  {fileSize(speed)}/s · About{" "}
                  {videoTime(Math.ceil((stats.total - stats.sent) / speed))}{" "}
                  left
                </span>
              )}
            </div>
          )}
          {!compact && (
            <div className="upload-readiness">
              <Play size={16} aria-hidden="true" />
              <div>
                <strong>
                  {preparing
                    ? "Playback"
                    : "Preparing playback · " +
                      videoTime(ready) +
                      " of " +
                      videoTime(target) +
                      " available"}
                </strong>
                <p>{startHint(threshold, video.durationSeconds)}</p>
              </div>
            </div>
          )}
          {!compact && host && (
            <p>
              Keep this tab open and in the foreground. Refreshing or closing it
              stops the upload.
            </p>
          )}
          {(compact || host) && (
            <TechnicalDetails
              expanded={compact}
              video={video}
              upload={upload}
              segmentSeconds={settings.segmentDurationSeconds}
            />
          )}
        </>
      )}
      {!compact && controls}
    </div>
  );
}
