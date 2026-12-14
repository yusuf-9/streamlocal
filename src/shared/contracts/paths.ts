export const publicPages = {
  "/": {
    title: "Streamlocal",
    description: "Share a local video in a private watch party.",
  },
  "/about": {
    title: "About Streamlocal",
    description: "How Streamlocal watch parties work.",
  },
  "/privacy": {
    title: "Privacy | Streamlocal",
    description: "Room data and privacy in Streamlocal.",
  },
  "/terms": {
    title: "Terms | Streamlocal",
    description: "Terms for using Streamlocal.",
  },
} as const;

export type PublicPath = keyof typeof publicPages;
export const ROOM_ROUTE = "/room/:roomId";
export const ROOM_SHELL_ASSET = "/room-shell";
export const CREATE_AND_JOIN_PATH = "/api/rooms/create-and-join";
export const roomPath = (roomId: string): string =>
  `/room/${encodeURIComponent(roomId)}`;
export const joinPath = (roomId: string): string =>
  `/api/rooms/${encodeURIComponent(roomId)}/join`;
export const socketPath = (roomId: string): string =>
  `/api/rooms/${encodeURIComponent(roomId)}/ws`;
export const mediaPath = (
  roomId: string,
  videoId: string,
  filename: string,
): string =>
  `/api/rooms/${encodeURIComponent(roomId)}/videos/${encodeURIComponent(videoId)}/media/${encodeURIComponent(filename)}`;

export const SOCKET_PATH_PATTERN = /^\/api\/rooms\/([^/]+)\/ws$/;
export const JOIN_PATH_PATTERN = /^\/api\/rooms\/([^/]+)\/join$/;
export const MEDIA_PATH_PATTERN =
  /^\/api\/rooms\/([^/]+)\/videos\/([^/]+)\/media\/([^/]+)$/;
export const ROOM_PATH_PATTERN = /^\/room\/([^/]+)\/?$/;
