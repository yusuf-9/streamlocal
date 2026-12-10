import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ArrowDownToLine,
  ArrowLeft,
  Check,
  ChevronRight,
  CircleHelp,
  Copy,
  Headphones,
  Link2,
  LoaderCircle,
  LockKeyhole,
  Mic,
  MicOff,
  Moon,
  Pause,
  Play,
  Plus,
  Radio,
  Send,
  Settings2,
  ShieldCheck,
  Sun,
  Users,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { Participant } from "../shared/contracts";
import { toUserMessage } from "./domain/app-error";
import { useRoomStore } from "./store/room-store";
import { useUploadStore } from "./store/upload-store";
import { PlaybackController } from "./services/playback-controller";
import { RoomManager } from "./services/room-manager";
import { VideoUploadManager } from "./services/video-upload-manager";

const roomManager = new RoomManager();
const uploadManager = new VideoUploadManager();
const SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY;

declare global {
  interface Window {
    turnstile?: { render(target: HTMLElement, options: Record<string, unknown>): string; reset(id?: string): void };
  }
}

export default function App() {
  const [roomId, setRoomId] = useState(() => new URLSearchParams(location.search).get("room"));
  const [theme, setTheme] = useState(() => localStorage.getItem("streamlocal-theme") ?? "dark");
  const [checkingRoom, setCheckingRoom] = useState(false);
  const room = useRoomStore((state) => state.room);
  const error = useRoomStore((state) => state.error);
  const busy = useRoomStore((state) => state.busy);
  const participantId = useRoomStore((state) => state.participantId);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    localStorage.setItem("streamlocal-theme", theme);
  }, [theme]);

  useEffect(() => {
    const handlePop = () => setRoomId(new URLSearchParams(location.search).get("room"));
    window.addEventListener("popstate", handlePop);
    return () => window.removeEventListener("popstate", handlePop);
  }, []);

  useEffect(() => {
    if (!roomId) return;
    if (useRoomStore.getState().room?.id === roomId && useRoomStore.getState().participantId) return;
    setCheckingRoom(true);
    void roomManager.loadRoom(roomId).then(async (snapshot) => {
      if (snapshot.status === "expired") return;
      try {
        await roomManager.resume(roomId);
      } catch {
        // A new invitee has no room cookie yet; show the name entry form.
      }
    }).catch((cause: unknown) => useRoomStore.getState().setError(toUserMessage(cause))).finally(() => setCheckingRoom(false));
  }, [roomId]);

  function navigateToRoom(id: string) {
    history.pushState({}, "", `/?room=${encodeURIComponent(id)}`);
    setRoomId(id);
  }

  async function create(name: string, turnstileToken?: string) {
    try {
      const id = await roomManager.createRoom(name, turnstileToken);
      navigateToRoom(id);
      const voice = await roomManager.connectAsListener();
      if (voice.error) useRoomStore.getState().setError(voice.error);
    } catch (cause) {
      useRoomStore.getState().setError(toUserMessage(cause));
    }
  }

  async function join(name: string, turnstileToken?: string) {
    if (!roomId) return;
    try {
      await roomManager.join(roomId, name, turnstileToken);
      const voice = await roomManager.connectAsListener();
      if (voice.error) useRoomStore.getState().setError(voice.error);
    } catch (cause) {
      useRoomStore.getState().setError(toUserMessage(cause));
    }
  }

  async function resumeVoice() {
    try {
      const voice = await roomManager.connectAsListener();
      if (voice.error) useRoomStore.getState().setError(voice.error);
    } catch (cause) {
      useRoomStore.getState().setError(toUserMessage(cause));
    }
  }

  async function leave() {
    await roomManager.leave();
    history.pushState({}, "", "/");
    setRoomId(null);
  }

  if (!roomId) return <LandingPage onCreate={create} busy={busy} error={error} theme={theme} toggleTheme={() => setTheme(theme === "dark" ? "light" : "dark")} />;
  if (checkingRoom && !room) return <LoadingScreen label="Opening your room…" />;
  if (room?.status === "expired") return <ExpiredPage onHome={() => { history.pushState({}, "", "/"); setRoomId(null); }} />;
  if (room && participantId) return <RoomPage onLeave={leave} onResumeVoice={resumeVoice} theme={theme} toggleTheme={() => setTheme(theme === "dark" ? "light" : "dark")} />;
  return <JoinPage roomId={roomId} room={room} onJoin={join} busy={busy || checkingRoom} error={error} theme={theme} toggleTheme={() => setTheme(theme === "dark" ? "light" : "dark")} />;
}

function Brand({ compact = false }: { compact?: boolean }) {
  return <a className="brand" href="/" aria-label="Streamlocal home"><span className="brand-icon"><Radio size={18} /></span><span>streamlocal</span>{!compact && <span className="brand-beta">BETA</span>}</a>;
}

function ThemeButton({ theme, onClick }: { theme: string; onClick(): void }) {
  return <button className="icon-button" onClick={onClick} aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}>{theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}</button>;
}

function Header({ theme, toggleTheme }: { theme: string; toggleTheme(): void }) {
  return <header className="site-header"><Brand /><div className="header-actions"><a className="header-link" href="#how-it-works">How it works</a><ThemeButton theme={theme} onClick={toggleTheme} /></div></header>;
}

function LandingPage({ onCreate, busy, error, theme, toggleTheme }: { onCreate(name: string, token?: string): Promise<void>; busy: boolean; error: string | null; theme: string; toggleTheme(): void }) {
  const [name, setName] = useState("");
  const [joinInput, setJoinInput] = useState("");
  const [turnstileToken, setTurnstileToken] = useState("");
  const [joinError, setJoinError] = useState("");

  function joinRoom(event: FormEvent) {
    event.preventDefault();
    const id = parseRoomId(joinInput);
    if (!id) return setJoinError("Paste a valid room link or room ID.");
    history.pushState({}, "", `/?room=${encodeURIComponent(id)}`);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }

  return <div className="landing-shell">
    <Header theme={theme} toggleTheme={toggleTheme} />
    <main className="landing-main">
      <section className="hero-grid">
        <div className="hero-copy">
          <div className="eyebrow"><span className="eyebrow-dot" /> PRIVATE ROOMS · BROWSER ONLY</div>
          <h1>Your movie.<br /><span>Your people.</span></h1>
          <p className="hero-description">Watch your own video files together with friends, in original quality. Files up to 2 GB.</p>
          <div className="hero-proof"><span><ShieldCheck size={16} /> No re-encoding</span><span><LockKeyhole size={16} /> Private room media</span><span><Headphones size={16} /> Voice built in</span></div>
          <div className="hero-art" aria-hidden="true"><div className="art-ring ring-one" /><div className="art-ring ring-two" /><div className="art-screen"><div className="art-screen-shine" /><Play fill="currentColor" size={24} /></div><div className="art-orbit orbit-a" /><div className="art-orbit orbit-b" /></div>
        </div>
        <div className="entry-card">
          <div className="entry-tabs"><span className="entry-tab active"><Plus size={16} /> New room</span><span className="entry-private"><LockKeyhole size={13} /> Deleted after 24 hours</span></div>
          <h2>Start a watch party</h2>
          <p className="card-subtitle">Create a room, then invite your friends with a link.</p>
          <form onSubmit={(event) => { event.preventDefault(); void onCreate(name, turnstileToken || undefined); }}>
            <label className="field-label" htmlFor="host-name">Your display name</label>
            <input id="host-name" className="text-input" value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Alex" maxLength={32} required autoComplete="name" />
            <TurnstileField onToken={setTurnstileToken} />
            {(error || joinError) && <p className="inline-error">{error || joinError}</p>}
            <button className="primary-button wide" disabled={busy || (Boolean(SITE_KEY) && !turnstileToken)}>{busy ? <LoaderCircle className="spin" size={18} /> : <Plus size={18} />} Create a room <ChevronRight size={18} /></button>
            <div className="form-footnote"><span className="tiny-check"><Check size={11} /></span> No account. No installation. Just a link.</div>
          </form>
          <div className="entry-divider"><span>OR JOIN A FRIEND</span></div>
          <form className="join-row" onSubmit={joinRoom}>
            <input aria-label="Room link or code" className="text-input" value={joinInput} onChange={(event) => setJoinInput(event.target.value)} placeholder="Paste a room link or ID" />
            <button className="secondary-button" aria-label="Join room"><Link2 size={18} /></button>
          </form>
          <p className="limit-note"><CircleHelp size={14} /> Up to 12 people · Rooms and chat expire 24 hours after creation</p>
        </div>
      </section>
      <section className="how-section" id="how-it-works"><div><span className="section-kicker">HOW IT WORKS</span><h2>Made for the movie night you already planned.</h2></div><div className="steps-grid"><Step number="01" title="Pick your file" text="Your browser prepares a stream from your local video. The file stays in your hands." /><Step number="02" title="Share one link" text="Friends join the room, the voice call, and the chat. No copies or accounts needed." /><Step number="03" title="Watch together" text="The host controls playback. Everyone watches the original video stream." /></div></section>
      <footer className="site-footer"><Brand compact /><span>Local files, shared moments.</span><a href="#terms">Terms & privacy</a></footer>
    </main>
  </div>;
}

function TurnstileField({ onToken }: { onToken(token: string): void }) {
  const ref = useMemo(() => ({ current: null as HTMLDivElement | null }), []);
  useEffect(() => {
    if (!SITE_KEY || !ref.current) return;
    let cancelled = false;
    const render = () => {
      if (cancelled || !ref.current || !window.turnstile) return;
      window.turnstile.render(ref.current, { sitekey: SITE_KEY, theme: "auto", callback: (token: string) => onToken(token), "expired-callback": () => onToken("") });
    };
    const existing = document.querySelector<HTMLScriptElement>("script[data-turnstile]");
    if (existing && window.turnstile) render();
    else if (!existing) {
      const script = document.createElement("script");
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async = true;
      script.defer = true;
      script.dataset.turnstile = "true";
      script.onload = render;
      document.head.append(script);
    }
    return () => { cancelled = true; };
  }, [onToken, ref]);
  return SITE_KEY ? <div ref={ref} className="turnstile-slot" /> : null;
}

function JoinPage({ roomId, room, onJoin, busy, error, theme, toggleTheme }: { roomId: string; room: ReturnType<typeof useRoomStore.getState>["room"]; onJoin(name: string, token?: string): Promise<void>; busy: boolean; error: string | null; theme: string; toggleTheme(): void }) {
  const [name, setName] = useState("");
  const [token, setToken] = useState("");
  const count = room?.participants.length ?? 0;
  const full = room ? count >= room.participantLimit : false;
  return <div className="landing-shell"><header className="site-header"><Brand /><ThemeButton theme={theme} onClick={toggleTheme} /></header><main className="join-page">
    <button className="back-link" onClick={() => { history.pushState({}, "", "/"); window.dispatchEvent(new PopStateEvent("popstate")); }}><ArrowLeft size={16} /> Back home</button>
    <div className="join-card">
      <div className="room-stamp"><Radio size={18} /> ROOM INVITE</div>
      <h1>{full ? "This room is full." : "You're invited."}</h1>
      <p>{full ? "This room has reached its 12 person limit. Ask the host to try again later." : "Choose a name, check your mic, and settle in. You'll be live when you join."}</p>
      <div className="join-room-meta"><span><Users size={15} /> {count}/{room?.participantLimit ?? 12} here</span><span><LockKeyhole size={15} /> Private media</span></div>
      {!full && <form onSubmit={(event) => { event.preventDefault(); void onJoin(name, token || undefined); }}>
        <label className="field-label" htmlFor="guest-name">Your display name</label>
        <input id="guest-name" className="text-input" value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Sam" maxLength={32} required autoComplete="name" />
        <div className="mic-check"><span className="mic-check-icon"><Mic size={16} /></span><span><b>You will be live when you join</b><small>Headphones recommended to avoid echo</small></span><span className="mic-wave"><i /><i /><i /></span></div>
        <TurnstileField onToken={setToken} />
        {(error || room?.status === "expired") && <p className="inline-error">{error || "This room has expired."}</p>}
        <button className="primary-button wide" disabled={busy || (Boolean(SITE_KEY) && !token)}>{busy ? <LoaderCircle size={18} className="spin" /> : <Mic size={18} />} Join room</button>
      </form>}
      <p className="room-id-note">Room {roomId.slice(0, 8).toUpperCase()} · Deleted 24 hours after creation</p>
    </div>
  </main></div>;
}

function RoomPage({ onLeave, onResumeVoice, theme, toggleTheme }: { onLeave(): Promise<void>; onResumeVoice(): Promise<void>; theme: string; toggleTheme(): void }) {
  const room = useRoomStore((state) => state.room);
  const participantId = useRoomStore((state) => state.participantId);
  const connection = useRoomStore((state) => state.connection);
  const voiceState = useRoomStore((state) => state.voiceState);
  const error = useRoomStore((state) => state.error);
  const participants = room?.participants ?? [];
  const self = participants.find((person) => person.id === participantId);
  const isHost = self?.role === "host";
  const [muted, setMuted] = useState(false);
  const [subtitleOn, setSubtitleOn] = useState(false);
  const [tab, setTab] = useState<"people" | "chat">("chat");
  const [copied, setCopied] = useState(false);
  const playbackController = useMemo(() => new PlaybackController(roomManager), []);
  const playback = room?.playback;
  const video = room?.video;
  const hasVideo = Boolean(video);
  const { uploadedThrough = 0, duration = 0 } = video ?? {};

  useEffect(() => {
    const element = document.querySelector<HTMLVideoElement>("#room-player");
    if (!element) return;
    playbackController.attach(element);
    return () => playbackController.dispose();
  }, [playbackController]);

  useEffect(() => {
    playbackController.loadCurrentVideo();
  }, [video?.id, video?.livePlaylistUrl, playbackController]);

  useEffect(() => {
    if (playback) playbackController.sync(playback.position, playback.state);
  }, [playback?.version, playback?.state, playback?.position, playbackController]);

  async function copyInvite() {
    await navigator.clipboard.writeText(`${location.origin}/?room=${room?.id}`);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }

  const progress = duration > 0 ? Math.min(100, (uploadedThrough / duration) * 100) : 0;

  return <div className="room-shell">
    <header className="room-header"><Brand compact /><div className="room-header-center"><span className={`connection-dot ${connection}`} /><span>{connection === "connected" ? "ROOM LIVE" : connection === "reconnecting" ? "RECONNECTING" : "CONNECTING"}</span><span className="header-divider" /><span className="room-code">{room?.id.slice(0, 8).toUpperCase()}</span></div><div className="room-header-actions"><ThemeButton theme={theme} onClick={toggleTheme} /><button className="invite-button" onClick={() => void copyInvite()}>{copied ? <Check size={15} /> : <Copy size={15} />}<span>{copied ? "Copied" : "Invite"}</span></button></div></header>
    {connection === "reconnecting" && <div className="room-banner reconnect-banner"><LoaderCircle className="spin" size={15} /> Connection interrupted. Reconnecting to your room…</div>}
    {error && <div className="room-banner error-banner"><span>{error}</span><button onClick={() => useRoomStore.getState().setError(null)}>Dismiss</button></div>}
    <main className="room-layout">
      <section className="watch-column">
        <div className={`player-frame ${hasVideo ? "has-video" : ""}`}>
          <video id="room-player" playsInline />
          {!hasVideo && <div className="empty-player"><div className="empty-player-art"><div className="empty-orbit" /><Play size={27} fill="currentColor" /></div><h2>{isHost ? "Your room is ready." : "The host is setting things up."}</h2><p>{isHost ? "Load a video to start the movie night." : "Grab a drink. The video will appear here."}</p>{isHost && <HostVideoUploader />}</div>}
        </div>
        {hasVideo && <div className="movie-toolbar"><div className="movie-title"><span className="movie-status-dot" /><div><strong>{video?.title}</strong><small>{video?.state === "ready" ? "Ready to watch" : `Uploaded to ${formatTime(uploadedThrough)}`}</small></div></div><div className="movie-actions"><label className="local-volume"><Volume2 size={16} /><input type="range" min="0" max="1" step="0.01" defaultValue="1" onChange={(event) => playbackController.setMovieVolume(Number(event.target.value))} aria-label="Movie volume" /></label>{video?.hasSubtitles && <button className={`tool-button ${subtitleOn ? "selected" : ""}`} onClick={() => { const next = !subtitleOn; setSubtitleOn(next); playbackController.setSubtitleEnabled(next); }}>CC</button>}</div></div>}
        {hasVideo && isHost && <div className="host-playback"><button className="play-control" onClick={() => void playbackController.togglePlayback()}>{playback?.state === "playing" ? <Pause size={18} /> : <Play size={18} fill="currentColor" />}{playback?.state === "playing" ? "Pause for everyone" : "Play for everyone"}</button><div className="uploaded-track"><span>UPLOADED</span><div className="progress-track"><i style={{ width: `${progress}%` }} /></div><small>{formatTime(uploadedThrough)} / {formatTime(duration)}</small></div></div>}
        {hasVideo && !isHost && <div className="viewer-note"><LockKeyhole size={14} /> The host controls playback. Your movie volume and subtitles are yours.</div>}
        {!hasVideo && <div className="waiting-details"><div><span className="status-label">ROOM STATUS</span><strong>{room?.status === "dormant" ? "Room is waiting" : "Waiting for the host"}</strong></div><div><span className="status-label">EXPIRES</span><strong>{room ? formatExpiry(room.expiresAt) : "—"}</strong></div></div>}
      </section>
      <aside className="room-sidebar">
        <div className="sidebar-tabs"><button className={tab === "chat" ? "active" : ""} onClick={() => setTab("chat")}>Room chat</button><button className={tab === "people" ? "active" : ""} onClick={() => setTab("people")}>People <span>{participants.length}</span></button></div>
        {tab === "chat" ? <ChatPanel /> : <PeoplePanel participants={participants} self={self ?? null} onVolume={(id, value) => roomManager.setRemoteVolume(id, value)} />}
      </aside>
    </main>
    <footer className="room-controls"><div className="self-identity"><Avatar participant={self} self /><div><strong>{self?.name ?? "You"}</strong><small>{isHost ? "Host" : "In the room"}</small></div></div><div className="call-center"><span className="headphones-note"><Headphones size={14} /> Headphones recommended</span><button className={`mic-control ${muted ? "muted" : ""}`} onClick={() => { if (voiceState !== "connected") { void onResumeVoice(); return; } const next = !muted; setMuted(next); roomManager.setMuted(next); }}><span className="mic-control-icon">{voiceState !== "connected" ? <Mic size={17} /> : muted ? <MicOff size={17} /> : <Mic size={17} />}</span><span>{voiceState !== "connected" ? "Connect audio" : muted ? "Unmute" : "Mute"}</span></button></div><div className="footer-right"><button className="people-count"><Users size={16} /> {participants.length}/{room?.participantLimit ?? 12}</button><button className="leave-button" onClick={() => void onLeave()}><ArrowLeft size={16} /><span>Leave</span></button></div></footer>
    {self?.status === "listener" && <button className="listener-retry" onClick={() => void onResumeVoice()}><Mic size={15} /> Try microphone again</button>}
  </div>;
}

function HostVideoUploader() {
  const file = useUploadStore((state) => state.file);
  const tracks = useUploadStore((state) => state.tracks);
  const audioTrack = useUploadStore((state) => state.audioTrack);
  const subtitleTrack = useUploadStore((state) => state.subtitleTrack);
  const busy = useUploadStore((state) => state.busy);
  const status = useUploadStore((state) => state.status);
  const error = useUploadStore((state) => state.error);
  return <div className="upload-box">
    {!file ? <label className="upload-select"><input type="file" accept="video/*,.mkv,.mov,.m4v,.webm" onChange={(event) => void uploadManager.selectFile(event.target.files?.[0] ?? null)} /><span className="upload-select-icon"><ArrowDownToLine size={20} /></span><strong>Choose a video file</strong><small>Up to 2 GiB · MP4, MOV, MKV and more</small><span className="select-file-button"><Plus size={16} /> Select file</span></label> : <div className="upload-config"><div className="selected-file"><div className="file-badge">MP4</div><div><strong>{file.name}</strong><small>{formatBytes(file.size)}</small></div><button className="subtle-icon" disabled={busy} onClick={() => void uploadManager.selectFile(null)} aria-label="Remove selected file">×</button></div>
      {tracks.length > 0 && <div className="track-selectors"><label>Audio track<select value={audioTrack ?? ""} onChange={(event) => uploadManager.setAudioTrack(Number(event.target.value))}>{tracks.filter((track) => track.type === "Audio").map((track) => <option key={track.index} value={track.index}>{track.info.slice(0, 72)}</option>)}</select></label><label>Subtitles<select value={subtitleTrack ?? "none"} onChange={(event) => uploadManager.setSubtitleTrack(event.target.value === "none" ? null : Number(event.target.value))}><option value="none">No subtitles</option>{tracks.filter((track) => track.type === "Subtitle").map((track) => <option key={track.index} value={track.index} disabled={!track.supported}>{track.info.slice(0, 72)}{track.supported ? " · Text" : " · Image subtitles unavailable"}</option>)}</select></label></div>}
      {status && <div className="upload-status"><span className={busy ? "status-spinner" : "status-success"}>{busy ? <LoaderCircle size={15} className="spin" /> : <Check size={15} />}</span>{status}</div>}
      {error && <p className="inline-error">{error}</p>}
      <button className="primary-button upload-start" disabled={busy || !tracks.length} onClick={() => void uploadManager.start()}>{busy ? <LoaderCircle className="spin" size={17} /> : <Play size={16} fill="currentColor" />} {busy ? "Preparing and uploading…" : "Load video"}</button>
      <p className="upload-privacy"><LockKeyhole size={13} /> Video objects are private. Room access is required.</p>
    </div>}
  </div>;
}

function ChatPanel() {
  const messages = useRoomStore((state) => state.messages);
  const selfId = useRoomStore((state) => state.participantId);
  const [text, setText] = useState("");
  function submit(event: FormEvent) {
    event.preventDefault();
    const cleaned = text.trim();
    if (!cleaned) return;
    roomManager.sendChat(cleaned);
    setText("");
  }
  return <div className="chat-panel"><div className="chat-history">{messages.length === 0 ? <div className="chat-empty"><div className="chat-empty-icon"><Send size={17} /></div><strong>The chat starts here</strong><span>Send a note to everyone in the room.</span></div> : messages.slice(-250).map((message) => <div className={`chat-message ${message.participantId === selfId ? "own" : ""}`} key={message.id}><div className="chat-message-head"><Avatar name={message.name} /><strong>{message.name}{message.participantId === selfId ? <small> YOU</small> : null}</strong><time>{formatClock(message.createdAt)}</time></div><p>{message.text}</p></div>)}</div><form className="chat-compose" onSubmit={submit}><input value={text} onChange={(event) => setText(event.target.value)} maxLength={1000} placeholder="Message the room…" aria-label="Chat message" /><button disabled={!text.trim()} aria-label="Send message"><Send size={17} /></button></form><div className="chat-retention"><LockKeyhole size={12} /> Chat is kept until this room expires.</div></div>;
}

function PeoplePanel({ participants, self, onVolume }: { participants: Participant[]; self: Participant | null; onVolume(id: string, volume: number): void }) {
  return <div className="people-panel"><div className="people-summary"><span className="live-mini-dot" /> {participants.length} IN THIS ROOM</div>{participants.length === 0 ? <div className="chat-empty"><Users size={20} /><strong>Room is quiet</strong></div> : participants.map((participant, index) => <div className="person-row" key={participant.id}><Avatar participant={participant} /><div className="person-info"><strong>{participant.name}{participant.id === self?.id ? <small> YOU</small> : null}</strong><span>{participant.role === "host" ? "Host" : participant.status === "reconnecting" ? "Reconnecting" : participant.status === "listener" ? "Listening" : participant.muted ? "Muted" : "In the room"}</span></div>{participant.id !== self?.id && <label className="person-volume" title={`Volume for ${participant.name}`}><VolumeX size={14} /><input type="range" min="0" max="1" step="0.05" defaultValue="1" onChange={(event) => onVolume(participant.id, Number(event.target.value))} /></label>}{participant.role === "host" && <span className="host-pill">HOST</span>}</div>)}</div>;
}

function Avatar({ participant, name, self = false }: { participant?: Participant | null; name?: string; self?: boolean }) {
  const label = name ?? participant?.name ?? "?";
  const color = (label.toLowerCase().charCodeAt(0) || 0) % 5;
  return <span className={`avatar avatar-${color} ${self ? "avatar-self" : ""}`}>{label.slice(0, 1).toUpperCase()}<i className={participant?.status === "reconnecting" ? "avatar-reconnecting" : participant?.muted ? "avatar-muted" : "avatar-online"} /></span>;
}

function ExpiredPage({ onHome }: { onHome(): void }) {
  return <div className="expired-page"><Brand /><div className="expired-card"><div className="expired-icon"><LockKeyhole size={22} /></div><span className="section-kicker">ROOM EXPIRED</span><h1>This room has reached the end.</h1><p>Rooms, video, and chat are deleted 24 hours after creation. Start a fresh room for your next watch party.</p><button className="primary-button" onClick={onHome}><Plus size={17} /> Create a new room</button></div></div>;
}

function LoadingScreen({ label }: { label: string }) {
  return <div className="loading-screen"><Brand /><span className="loading-mark"><LoaderCircle className="spin" size={20} /></span><p>{label}</p></div>;
}

function Step({ number, title, text }: { number: string; title: string; text: string }) {
  return <article className="step-card"><span>{number}</span><h3>{title}</h3><p>{text}</p></article>;
}

function parseRoomId(value: string): string | null {
  try {
    const url = new URL(value);
    const room = url.searchParams.get("room");
    if (room && /^[0-9a-f-]{36}$/i.test(room)) return room;
  } catch { /* value may be an ID */ }
  return /^[0-9a-f-]{36}$/i.test(value.trim()) ? value.trim() : null;
}

function formatBytes(bytes: number): string {
  return bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)} GiB` : `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
}

function formatTime(seconds: number): string {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 3600)}:${String(Math.floor((whole % 3600) / 60)).padStart(2, "0")}:${String(whole % 60).padStart(2, "0")}`;
}

function formatClock(timestamp: number): string {
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(timestamp);
}

function formatExpiry(timestamp: number): string {
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(timestamp);
}
