import { useState } from "react";
import NoticeCard from "@/common/components/notice-card";
import type { Notice } from "@/common/models/notice";
import { formatBytes, formatDuration } from "@/common/utils";
import {
  usePublicConfig,
  usePublicConfigUnavailable,
} from "@/app/providers/public-config.context";
import CreateRoomForm from "./components/create-room-form";
import JoinByLinkForm from "./components/join-by-link-form";

export default function Landing() {
  const config = usePublicConfig();
  const configUnavailable = usePublicConfigUnavailable();
  const [notice, setNotice] = useState<Notice | null>(null);

  return (
    <main className="page-shell">
      <header className="brand">
        <span className="brand-mark" aria-hidden="true">
          S
        </span>
        <span>streamlocal</span>
      </header>

      <section className="hero">
        <p className="eyebrow">A little closer, wherever you are</p>
        <h1>
          Watch <span>together.</span>
        </h1>
        <p className="intro">
          Start a watch party from a video on your computer. There is a voice
          call in the room, and friends do not need the file.
        </p>
        {config ? (
          <div className="promise-row">
            <span>{formatBytes(config.maxUploadBytes)}</span>
            <span>
              Rooms and videos are deleted after{" "}
              {formatDuration(config.roomTtlSeconds)}
            </span>
          </div>
        ) : configUnavailable ? (
          <p className="intro" role="status">
            Room limits could not be loaded, so creating a room is unavailable.
            Refresh the page to try again.
          </p>
        ) : null}
      </section>

      <section className="entry-grid" aria-label="Room options">
        <CreateRoomForm onNotice={setNotice} />
        <JoinByLinkForm onNotice={setNotice} />
      </section>

      {notice && <NoticeCard notice={notice} />}

      <footer>
        Private rooms for good company. Your room and video are removed after{" "}
        {formatDuration(config?.roomTtlSeconds)}.
      </footer>
    </main>
  );
}
