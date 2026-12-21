import { fileSize } from "../upload-format";
import { FileVideo, X } from "lucide-react";
import Button from "@/common/components/Button";
import { videoTime } from "@/shared/media/playback";
import type { RoomSnapshot } from "@/shared/contracts/domain";

type Video = NonNullable<RoomSnapshot["video"]>;
type MediaInfo = Pick<
  Video,
  "filename" | "fileSizeBytes" | "videoCodec" | "audioCodec" | "hasSubtitles"
> &
  Partial<Pick<Video, "width" | "height" | "durationSeconds" | "frameRate">>;

/**
 * Keeps basic video information visible without opening technical details.
 */
export function FileSummary({
  video,
  remove,
}: {
  video: MediaInfo;
  remove?: () => void;
}) {
  return (
    <div className="upload-summary">
      <FileVideo size={22} aria-hidden="true" />
      <div>
        <strong title={video.filename} dir="auto">
          {video.filename}
        </strong>
        <p>
          {[
            video.height && video.width + " × " + video.height,
            video.durationSeconds && videoTime(video.durationSeconds),
            fileSize(video.fileSizeBytes),
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      {remove && (
        <Button
          className="button-ghost"
          aria-label="Remove selected video"
          onClick={remove}
        >
          <X size={18} />
        </Button>
      )}
    </div>
  );
}

/**
 * Shows selected stream properties and publication counts where available.
 */
export function TechnicalDetails({
  video,
  segmentSeconds,
  expanded = false,
  upload,
}: {
  video: MediaInfo;
  segmentSeconds: number;
  expanded?: boolean;
  upload?: RoomSnapshot["upload"];
}) {
  const rows = [
    ["Video codec", video.videoCodec.toUpperCase()],
    ["Audio codec", video.audioCodec?.toUpperCase() ?? "None"],
    ["Frame rate", video.frameRate ? video.frameRate + " fps" : null],
    [
      "Source bitrate",
      video.durationSeconds
        ? ((video.fileSizeBytes * 8) / video.durationSeconds / 1e6).toFixed(2) +
          " Mbps"
        : null,
    ],
    ["Stream format", "HLS · fragmented MP4"],
    ["Target segment length", segmentSeconds + " s"],
    [
      "Published segments",
      upload?.totalSegments
        ? upload.uploadedSegments + " / " + upload.totalSegments
        : null,
    ],
    ["Subtitles", video.hasSubtitles ? "WebVTT" : "None"],
    ["Processing", "Stream copy"],
  ];
  const fields = (
    <dl>
      {rows.map(
        ([key, value]) =>
          value && (
            <div key={key}>
              <dt>{key}</dt>
              <dd>{value}</dd>
            </div>
          ),
      )}
    </dl>
  );
  if (expanded)
    return (
      <section className="upload-details">
        <h4>Technical details</h4>
        {fields}
      </section>
    );
  return (
    <details className="upload-details">
      <summary>Technical details</summary>
      {fields}
    </details>
  );
}
