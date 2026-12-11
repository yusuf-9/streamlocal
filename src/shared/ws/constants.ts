export const PROTOCOL_VERSION = 1 as const;

/**
 * Room WebSocket events. Client -> server events are kept separate from
 * server -> client events so both sides can share one contract.
 */
export const EVENTS = {
  // client -> server
  ROOM_RESUME: "room:resume",
  PARTICIPANT_LEAVE: "participant:leave",
  AUDIO_MUTE: "audio:mute",
  AUDIO_ACTIVITY: "audio:activity",
  CHAT_SEND: "chat:send",
  PLAYBACK_PLAY: "playback:play",
  PLAYBACK_PAUSE: "playback:pause",
  PLAYBACK_SEEK: "playback:seek",
  PLAYBACK_BUFFERING: "playback:buffering",

  // server -> client
  ROOM_SNAPSHOT: "room:snapshot",
  PARTICIPANT_JOINED: "participant:joined",
  PARTICIPANT_UPDATED: "participant:updated",
  PARTICIPANT_LEFT: "participant:left",
  CHAT_MESSAGE: "chat:message",
  CHAT_ACK: "chat:ack",
  PLAYBACK_CHANGED: "playback:changed",
  PLAYBACK_WAITING: "playback:waiting-for-upload",
  PLAYBACK_RESUMED: "playback:resumed",
  UPLOAD_PROGRESS: "upload:progress",
  UPLOAD_HOST_DISCONNECTED: "upload:host-disconnected",
  ERROR: "error",
} as const;

export type RoomEvent = (typeof EVENTS)[keyof typeof EVENTS];
