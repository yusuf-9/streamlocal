import { z } from "zod";
import {
  PROTOCOL_VERSION,
  clientToServerMessageSchema,
  type ClientToServerMessage,
} from "../../../src/shared/ws";

const protocolEnvelopeSchema = z.object({
  version: z.unknown().optional(),
});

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

  const envelope = protocolEnvelopeSchema.safeParse(value);
  if (!envelope.success) {
    return {
      ok: false,
      code: "INVALID_MESSAGE",
      message: "Message must be a JSON object.",
    };
  }

  if (envelope.data.version !== PROTOCOL_VERSION) {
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
