export const publicPages = {
  "/": {
    title: "Streamlocal — Watch local video together, without quality loss",
    description:
      "Stream a video from your device in a private watch party without transcoding or quality loss. Share one link, watch in sync, chat and talk by voice — no accounts.",
  },
  "/about": {
    title: "About Streamlocal",
    description:
      "How Streamlocal streams local video without quality loss: stream-copy hosting, room limits, compatibility and open source.",
  },
  "/privacy": {
    title: "Privacy | Streamlocal",
    description:
      "What room participants and Cloudflare services can see, what stays in your browser, and how temporary rooms are deleted.",
  },
  "/terms": {
    title: "Terms | Streamlocal",
    description:
      "Acceptable use, content responsibility and service limitations for Streamlocal watch rooms.",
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
export const membershipPath = (roomId: string): string =>
  `/api/rooms/${encodeURIComponent(roomId)}/membership`;
export const mediaPath = (
  roomId: string,
  videoId: string,
  filename: string,
): string =>
  `/api/rooms/${encodeURIComponent(roomId)}/videos/${encodeURIComponent(videoId)}/media/${encodeURIComponent(filename)}`;

export const SOCKET_PATH_PATTERN = /^\/api\/rooms\/([^/]+)\/ws$/;
export const MEMBERSHIP_PATH_PATTERN = /^\/api\/rooms\/([^/]+)\/membership$/;
export const JOIN_PATH_PATTERN = /^\/api\/rooms\/([^/]+)\/join$/;
export const MEDIA_PATH_PATTERN =
  /^\/api\/rooms\/([^/]+)\/videos\/([^/]+)\/media\/([^/]+)$/;
export const ROOM_PATH_PATTERN = /^\/room\/([^/]+)\/?$/;
