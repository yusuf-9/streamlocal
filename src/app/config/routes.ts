import { roomIdSchema } from "@/shared/rest";

export const routes = {
  home: "/",
  room: (roomId: string) => `/rooms/${roomId}`,
};

const ROOM_PATH_PATTERN = /^\/rooms\/([a-f0-9-]{36})\/?$/i;

export function parseRoomId(pathname: string): string | null {
  return pathname.match(ROOM_PATH_PATTERN)?.[1]?.toLowerCase() ?? null;
}

export function isRoomId(value: string): boolean {
  return roomIdSchema.safeParse(value).success;
}
