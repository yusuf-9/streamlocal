const app = document.querySelector("#app");
const params = new URLSearchParams(location.search);
let roomId = params.get("room");
let socket;
let memberId;
let publisher;
let localStream;
let iceServers = [];
const subscriptions = new Map();
const participants = new Map();
let muted = false;

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

function renderHome(error = "") {
  const joining = Boolean(roomId);
  app.innerHTML = `<section class="home-wrap">
    <div class="brand"><span class="brand-mark">s</span><span>streamlocal <b>voice</b></span></div>
    <div class="hero"><div class="eyebrow"><i></i> BROWSER VOICE ROOMS</div><h1>Talk it out.<br><em>Keep it simple.</em></h1>
    <p>A lightweight voice room, routed through Cloudflare Realtime. Create a room and share its link.</p>
    ${error ? `<div class="notice error">${escapeHtml(error)}</div>` : ""}
    <form id="create-form" class="create-card"><label for="display-name">Your name</label><input id="display-name" name="name" maxlength="32" placeholder="e.g. Alex" required autocomplete="name"><button class="primary" type="submit">${joining ? "Join this room" : "Create a room"} <span>↗</span></button><small>No account needed. Anyone with the room link can join.</small></form>
    ${joining ? `<div class="join-card"><span>Room code</span><code>${escapeHtml(roomId.slice(0, 8).toUpperCase())}</code></div>` : `<div class="join-card"><span>Joining an existing room?</span><button id="join-toggle" class="text-button">Enter a room code</button><form id="join-form" class="join-form hidden"><input name="room" placeholder="Paste room ID or invite link" required><button class="secondary">Join room</button></form></div>`}
    </div><footer>VOICE ONLY <span>·</span> CLOUDFLARE REALTIME SFU + TURN</footer>
  </section>`;
  document.querySelector("#create-form").addEventListener("submit", createRoom);
  document.querySelector("#join-toggle")?.addEventListener("click", () => document.querySelector("#join-form").classList.toggle("hidden"));
  document.querySelector("#join-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const value = new FormData(event.currentTarget).get("room").trim();
    let id = value;
    try { id = new URL(value).searchParams.get("room") || value; } catch { /* room ID entered directly */ }
    if (id) enterRoom(id);
  });
}

async function createRoom(event) {
  event.preventDefault();
  const name = new FormData(event.currentTarget).get("name").trim();
  if (roomId) {
    sessionStorage.setItem(`voice-name:${roomId}`, name);
    await enterRoom(roomId, name);
    return;
  }
  try {
    const response = await fetch("/api/rooms", { method: "POST" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not create a room.");
    sessionStorage.setItem(`voice-name:${result.roomId}`, name);
    await enterRoom(result.roomId, name);
  } catch (error) { renderHome(error.message); }
}

async function enterRoom(id, suppliedName) {
  roomId = id;
  const roomName = suppliedName || sessionStorage.getItem(`voice-name:${roomId}`) || "";
  if (!roomName) {
    renderHome("Enter your name to join this room.");
    return;
  }
  sessionStorage.setItem(`voice-name:${roomId}`, roomName);
  history.replaceState({}, "", `/?room=${encodeURIComponent(roomId)}`);
  renderRoom(roomName);
  try {
    const response = await fetch("/api/turn-credentials");
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not get TURN credentials.");
    iceServers = data.iceServers;
    connect(roomName);
  } catch (error) { setStatus(error.message, true); }
}

function renderRoom(name) {
  app.innerHTML = `<section class="room-shell">
    <header class="room-top"><a class="brand" href="/"><span class="brand-mark">s</span><span>streamlocal <b>voice</b></span></a><div class="room-code"><span class="live-dot"></span><span>VOICE ROOM</span><code>${escapeHtml(roomId.slice(0, 8).toUpperCase())}</code><button id="copy-link" title="Copy invite link">Copy invite</button></div></header>
    <main class="room-main"><div class="room-kicker">YOUR ROOM IS READY</div><h1>Good conversations<br><em>start here.</em></h1><div class="connection"><span id="status-dot" class="status-dot"></span><span id="status">Connecting to the room…</span></div>
      <div id="people" class="people"></div><div id="room-error" class="notice error hidden"></div>
    </main><footer class="call-controls"><div class="self"><div class="avatar">${escapeHtml(name.slice(0, 1).toUpperCase())}</div><span>You · ${escapeHtml(name)}</span></div><div class="actions"><button id="mute" class="control" disabled><span class="control-icon">◖</span><span>Mute</span></button><button id="leave" class="leave" disabled>Leave room</button></div><div class="hint">Headphones recommended</div></footer>
    <div id="audio-bin" class="audio-bin"></div>
  </section>`;
  document.querySelector("#copy-link").onclick = async () => {
    await navigator.clipboard.writeText(location.href);
    document.querySelector("#copy-link").textContent = "Copied";
    setTimeout(() => { const button = document.querySelector("#copy-link"); if (button) button.textContent = "Copy invite"; }, 1600);
  };
  document.querySelector("#mute").onclick = toggleMute;
  document.querySelector("#leave").onclick = leave;
}

function setStatus(message, error = false) {
  const status = document.querySelector("#status");
  if (status) status.textContent = message;
  const dot = document.querySelector("#status-dot");
  if (dot) dot.classList.toggle("bad", error);
  if (error) {
    const box = document.querySelector("#room-error");
    box.textContent = message;
    box.classList.remove("hidden");
  }
}

function connect(name) {
  const socketUrl = new URL(`/api/rooms/${encodeURIComponent(roomId)}/socket`, location.href);
  socketUrl.protocol = location.protocol === "https:" ? "wss:" : "ws:";
  socket = new WebSocket(socketUrl);
  socket.onopen = () => socket.send(JSON.stringify({ type: "join", name }));
  socket.onmessage = (event) => handleMessage(JSON.parse(event.data));
  socket.onerror = () => setStatus("Signaling connection failed. Check the local Worker and try again.", true);
  socket.onclose = () => {
    if (document.querySelector("#status") && !document.querySelector("#status").textContent.includes("left")) setStatus("Disconnected from the room.", true);
  };
}

async function handleMessage(message) {
  try {
    if (message.type === "joined") {
      memberId = message.memberId;
      sessionStorage.setItem(`voice-name:${roomId}`, document.querySelector(".self span").textContent.split(" · ").slice(1).join(" · "));
      document.querySelector("#leave").disabled = false;
      await startPublishing(message.publisherSessionId);
    } else if (message.type === "room-state") {
      for (const participant of message.participants) upsertParticipant(participant);
      renderPeople();
      for (const participant of message.participants) if (participant.id !== memberId && participant.published) subscribe(participant);
    } else if (message.type === "participant-joined" || message.type === "participant-published") {
      upsertParticipant(message.participant);
      renderPeople();
      if (message.participant.id !== memberId && message.participant.published) subscribe(message.participant);
    } else if (message.type === "participant-left") {
      participants.delete(message.memberId);
      subscriptions.get(message.memberId)?.close?.();
      subscriptions.delete(message.memberId);
      document.querySelector(`#audio-${message.memberId}`)?.remove();
      renderPeople();
    } else if (message.type === "participant-muted") {
      const participant = participants.get(message.memberId);
      if (participant) participant.muted = message.muted;
      renderPeople();
    } else if (message.type === "publish-answer") {
      await publisher.setRemoteDescription(message.sessionDescription);
      setStatus("Microphone connected · waiting for others", false);
      setControls(true);
    } else if (message.type === "subscribe-offer") {
      await answerSubscription(message);
    } else if (message.type === "subscribe-ready") {
      setStatus("Connected · your microphone is live", false);
    } else if (message.type === "error") {
      setStatus(message.message, true);
    }
  } catch (error) { setStatus(error.message || "Call setup failed.", true); }
}

function upsertParticipant(participant) {
  if (!participant?.id) return;
  participants.set(participant.id, { ...participants.get(participant.id), ...participant });
}

function renderPeople() {
  const people = document.querySelector("#people");
  if (!people) return;
  const all = [...participants.values()];
  people.innerHTML = all.length ? all.map((person, index) => `<div class="person ${person.id === memberId ? "is-you" : ""}">
    <div class="person-avatar avatar-color-${index % 4}">${escapeHtml((person.name || "?").slice(0, 1).toUpperCase())}<span class="sound-wave ${person.id === memberId && muted || person.muted ? "muted" : ""}"><i></i><i></i><i></i></span></div>
    <strong>${escapeHtml(person.name || "Guest")}${person.id === memberId ? " <small>(you)</small>" : ""}</strong><span class="person-state">${person.muted ? "Muted" : person.id === memberId ? "Your microphone" : "In the room"}</span>
  </div>`).join("") : `<div class="empty-room"><div class="empty-orbit">◉</div><strong>You're the first one here</strong><span>Copy the invite link to bring someone in.</span></div>`;
}

async function startPublishing(sessionId) {
  setStatus("Allow microphone access to join the conversation…");
  localStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
  publisher = new RTCPeerConnection({ iceServers });
  const transceiver = publisher.addTransceiver(localStream.getAudioTracks()[0], { direction: "sendonly" });
  const offer = await publisher.createOffer();
  await publisher.setLocalDescription(offer);
  await waitForIce(publisher);
  socket.send(JSON.stringify({ type: "publish-offer", sessionDescription: publisher.localDescription, mid: transceiver.mid }));
  publisher.onconnectionstatechange = () => {
    if (["failed", "disconnected"].includes(publisher.connectionState)) setStatus(`Microphone connection ${publisher.connectionState}.`, true);
  };
}

async function subscribe(participant) {
  if (!participant.publisherSessionId || !participant.published || participant.id === memberId || subscriptions.has(participant.id)) return;
  subscriptions.set(participant.id, { pending: true });
  socket.send(JSON.stringify({ type: "subscribe", memberId: participant.id }));
}

async function answerSubscription(message) {
  const pc = new RTCPeerConnection({ iceServers });
  subscriptions.set(message.memberId, pc);
  pc.ontrack = async (event) => {
    let audio = document.querySelector(`#audio-${message.memberId}`);
    if (!audio) {
      audio = document.createElement("audio");
      audio.id = `audio-${message.memberId}`;
      audio.autoplay = true;
      audio.playsInline = true;
      document.querySelector("#audio-bin").append(audio);
    }
    audio.srcObject = event.streams[0] || new MediaStream([event.track]);
    try { await audio.play(); } catch {
      setStatus("Tap the page once to enable remote audio playback.");
      document.body.addEventListener("pointerdown", () => audio.play().catch(() => {}), { once: true });
    }
  };
  await pc.setRemoteDescription(message.sessionDescription);
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  await waitForIce(pc);
  socket.send(JSON.stringify({ type: "subscribe-answer", memberId: message.memberId, sessionId: message.sessionId, sessionDescription: pc.localDescription }));
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === "failed") setStatus("A participant's audio connection failed.", true);
  };
}

function waitForIce(pc) {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const timeout = setTimeout(resolve, 8000);
    pc.addEventListener("icegatheringstatechange", () => {
      if (pc.iceGatheringState === "complete") { clearTimeout(timeout); resolve(); }
    });
  });
}

function toggleMute() {
  muted = !muted;
  for (const track of localStream?.getAudioTracks() ?? []) track.enabled = !muted;
  socket.send(JSON.stringify({ type: "mute", muted }));
  const button = document.querySelector("#mute");
  button.classList.toggle("muted", muted);
  button.querySelector("span:last-child").textContent = muted ? "Unmute" : "Mute";
  renderPeople();
}

function setControls(enabled) {
  document.querySelector("#mute").disabled = !enabled;
  document.querySelector("#leave").disabled = !enabled;
}

function leave() {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "leave" }));
  socket?.close();
  publisher?.close();
  for (const track of localStream?.getTracks() ?? []) track.stop();
  for (const pc of subscriptions.values()) pc.close?.();
  subscriptions.clear();
  location.href = "/";
}

if (roomId) renderHome(); else renderHome();
if (roomId) {
  const savedName = sessionStorage.getItem(`voice-name:${roomId}`);
  if (savedName) void enterRoom(roomId, savedName);
}
