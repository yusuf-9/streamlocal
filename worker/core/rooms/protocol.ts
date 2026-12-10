import {
  PROTOCOL_VERSION,
  clientToServerMessageSchema,
  type ClientToServerMessage,
} from "../../../src/shared/ws";

export type ProtocolParseResult =
  | { ok: true; message: ClientToServerMessage }
  | {
      ok: false;
      code: "INVALID_MESSAGE" | "PROTOCOL_VERSION";
      message: string;
    };

/** Parses a raw socket frame against the shared versioned protocol. */
export function parseProtocolMessage(raw: string): ProtocolParseResult {
  let value: unknown;
  try {
    value = JSON.parse(raw) as unknown;
  } catch {
    return {
      ok: false,
      code: "INVALID_MESSAGE",
      message: "Message must be valid JSON.",
    };
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {
      ok: false,
      code: "INVALID_MESSAGE",
      message: "Message must be a JSON object.",
    };
  }

  if ((value as { version?: unknown }).version !== PROTOCOL_VERSION) {
    return {
      ok: false,
      code: "PROTOCOL_VERSION",
      message: "Unsupported WebSocket protocol version.",
    };
  }

  const parsed = clientToServerMessageSchema.safeParse(value);
  if (!parsed.success) {
    return {
      ok: false,
      code: "INVALID_MESSAGE",
      message: "Message type is not supported.",
    };
  }

  return { ok: true, message: parsed.data };
}
