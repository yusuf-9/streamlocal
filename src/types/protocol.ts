export const PROTOCOL_VERSION = 1 as const;

export type ClientMessage =
  | {
      version: typeof PROTOCOL_VERSION;
      type: "room:resume";
      participantId: string;
    }
  | { version: typeof PROTOCOL_VERSION; type: "participant:leave" };

export type ServerMessage =
  | { version: typeof PROTOCOL_VERSION; type: "room:ready"; roomId: string }
  | {
      version: typeof PROTOCOL_VERSION;
      type: "error";
      code: string;
      message: string;
    };
