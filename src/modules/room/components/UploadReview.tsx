import { LoaderCircle, Upload } from "lucide-react";
import Button from "@/common/components/Button";
import type { PublicSettings } from "@/shared/config/settings";
import type { useVideoUpload } from "../hooks/use-video-upload";
import { trackDimensions } from "../services/media-selection";
import { FileSummary, TechnicalDetails } from "./UploadInfo";
import { startHint } from "../upload-format";

/**
 * Reviews the local file before any room video has been reserved.
 */
export default function UploadReview({
  session,
  connected,
  settings,
}: {
  session: ReturnType<typeof useVideoUpload>;
  connected: boolean;
  settings: PublicSettings;
}) {
  const { source, message, starting, retry } = session.view;
  if (!source) return null;
  const selected = (kind: keyof typeof source.selection) =>
    source.streams.find((stream) => stream.index === source.selection[kind]);
  const video = selected("video");
  const info = {
    filename: source.fileName,
    fileSizeBytes: source.fileSizeBytes,
    ...trackDimensions(video, source.duration ?? ""),
    videoCodec: video?.info.split(/[ ,]/)[0] ?? "Unknown",
    audioCodec: selected("audio")?.info.split(/[ ,]/)[0] ?? null,
    hasSubtitles: source.selection.subtitle !== null,
  };
  return (
    <>
      <h3>Prepare video</h3>
      <FileSummary
        video={info}
        remove={starting && !retry ? undefined : session.clearSelection}
      />
      <div className="upload-tracks">
        {(["video", "audio", "subtitle"] as const).map((kind) => {
          const tracks = source.streams.filter(
            (stream) => stream.kind === kind,
          );
          if (!tracks.length) return null;
          return (
            <label key={kind}>
              {kind} track
              <select
                disabled={starting}
                value={source.selection[kind] ?? ""}
                onChange={(e) =>
                  session.selectTrack(
                    kind,
                    e.target.value === "" ? null : Number(e.target.value),
                  )
                }
              >
                {kind === "subtitle" && <option value="">None</option>}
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
          );
        })}
      </div>
      <TechnicalDetails
        video={info}
        segmentSeconds={settings.segmentDurationSeconds}
      />
      <p>
        Tracks keep their original quality. A completed video can’t be replaced.
      </p>
      {(!starting || retry) && message && (
        <p role="alert" className="upload-error">
          {message}
        </p>
      )}
      <Button
        className="button-primary"
        disabled={!connected || (starting && !retry)}
        onClick={retry ? session.retry : session.start}
      >
        {starting && !retry ? (
          <>
            <LoaderCircle
              size={17}
              className="media-spinner"
              aria-hidden="true"
            />
            Starting upload…
          </>
        ) : (
          <>
            <Upload size={17} aria-hidden="true" />
            {retry ? "Retry upload" : "Start upload"}
          </>
        )}
      </Button>
      <p className="upload-hint">
        {startHint(settings.initialBufferSeconds, info.durationSeconds)}
      </p>
    </>
  );
}
