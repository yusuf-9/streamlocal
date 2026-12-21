import { Film, LoaderCircle, Upload } from "lucide-react";
import { useEffect, useRef } from "react";
import UploadReview from "./UploadReview";
import UploadProgress from "./UploadProgress";
import { toast } from "sonner";
import Button from "@/common/components/Button";
import type { PublicSettings } from "@/shared/config/settings";

import type { RoomConnection } from "../services/room-connection";
import { useRoomStore } from "../contexts/store.context";
import { useVideoUpload } from "../hooks/use-video-upload";

interface Props {
  connected: boolean;
  settings: PublicSettings;
  send: RoomConnection["sendUpload"];
}

/**
 * Keeps the picker mounted through inspection. A local selection opens
 * review, and the room’s video reservation takes over for all participants.
 */
export default function VideoUpload({ connected, settings, send }: Props) {
  const snapshot = useRoomStore((s) => s.snapshot);
  const uploadSession = useVideoUpload(connected, settings, send);
  const { source, inspectionStage, message, starting, canRetryInspection } =
    uploadSession.view;
  const host = snapshot?.selfParticipantId === snapshot?.room.hostParticipantId;
  const video = snapshot?.video;
  const upload = snapshot?.upload;
  const canChooseFile =
    host && connected && !video && !source && !starting && !inspectionStage;
  const previous = useRef(upload);
  useEffect(() => {
    const prior = previous.current;
    previous.current = upload;
    if (
      host &&
      upload?.status === "COMPLETED" &&
      prior?.id === upload.id &&
      prior.status !== "COMPLETED"
    ) {
      toast.success("Video uploaded");
    }
  }, [host, upload]);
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
          <UploadProgress
            key={video.id}
            video={video}
            upload={upload}
            session={uploadSession}
            settings={settings}
            host={host}
            connected={connected}
            playing={snapshot.playback.status !== "IDLE"}
          />
        ) : host && source ? (
          <UploadReview
            session={uploadSession}
            settings={settings}
            connected={connected}
          />
        ) : (
          <>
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
            {host && (
              <>
                <label className="upload-file">
                  <span>
                    <strong>Choose video</strong> or drop a file here
                  </span>
                  <input
                    className="sr-only"
                    type="file"
                    accept=".mp4,.mov,.mkv,.webm"
                    disabled={!canChooseFile}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (file) uploadSession.inspect(file);
                    }}
                  />
                </label>

                <div className="upload-phase upload-preparation" role="status">
                  {inspectionStage && (
                    <LoaderCircle
                      size={16}
                      aria-hidden="true"
                      className="media-spinner"
                    />
                  )}
                  {inspectionStage ? inspectionStage + "…" : message}
                </div>
                {canRetryInspection && (
                  <Button
                    disabled={!canChooseFile}
                    onClick={() => uploadSession.inspect()}
                  >
                    Retry inspection
                  </Button>
                )}
              </>
            )}
          </>
        )}
      </section>
    </div>
  );
}
