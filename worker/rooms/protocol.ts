import { PROTOCOL_VERSION } from "../../src/types/protocol";

export type ProtocolParseResult =
  | { ok: true; message: Record<string, unknown> }
  | {
      ok: false;
      code: "INVALID_MESSAGE" | "PROTOCOL_VERSION";
      message: string;
    };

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
  const message = value as Record<string, unknown>;
  if (message.version !== PROTOCOL_VERSION) {
    return {
      ok: false,
      code: "PROTOCOL_VERSION",
      message: "Unsupported WebSocket protocol version.",
    };
  }
  return { ok: true, message };
}
