import { describe, expect, it } from "vitest";
import {
  clientToServerMessageSchema,
  serverToClientMessageSchema,
  validateClientMessage,
} from "./schemas";

describe("room WebSocket protocol", () => {
  it("rejects malformed JSON", () => {
    expect(() => validateClientMessage("{")).toThrow();
  });

  it("rejects unsupported protocol versions", () => {
    expect(
      clientToServerMessageSchema.safeParse({
        version: 99,
        type: "room:resume",
      }).success,
    ).toBe(false);
  });

  it("accepts a version 1 message envelope", () => {
    expect(validateClientMessage({ version: 1, type: "room:resume" })).toEqual({
      version: 1,
      type: "room:resume",
    });
  });

  it("rejects unknown room events and unsupported fields", () => {
    expect(
      clientToServerMessageSchema.safeParse({
        version: 1,
        type: "room:delete",
      }).success,
    ).toBe(false);

    expect(
      clientToServerMessageSchema.safeParse({
        version: 1,
        type: "room:resume",
        participantId: "someone-else",
      }).success,
    ).toBe(false);
  });

  it("validates server participant events", () => {
    const result = serverToClientMessageSchema.safeParse({
      version: 1,
      type: "participant:joined",
      participant: {
        id: "11111111-1111-4111-8111-111111111111",
        displayName: "Ada",
        role: "host",
        presence: "active",
        microphoneAvailable: false,
      },
    });

    expect(result.success).toBe(true);
  });

  it("validates bounded chat send events and canonical chat messages", () => {
    expect(
      clientToServerMessageSchema.safeParse({
        version: 1,
        type: "chat:send",
        text: "hello",
        clientMessageId: "2a2cfd9c-78d4-4ff0-a970-d9b2a7f8bc10",
      }).success,
    ).toBe(true);
    expect(
      clientToServerMessageSchema.safeParse({
        version: 1,
        type: "chat:send",
        text: "x".repeat(4001),
        clientMessageId: "2a2cfd9c-78d4-4ff0-a970-d9b2a7f8bc10",
      }).success,
    ).toBe(false);
    expect(
      serverToClientMessageSchema.safeParse({
        version: 1,
        type: "chat:message",
        message: {
          id: "2a2cfd9c-78d4-4ff0-a970-d9b2a7f8bc10",
          participantId: "2a2cfd9c-78d4-4ff0-a970-d9b2a7f8bc10",
          displayName: "Viewer",
          text: "<b>hello</b>",
          createdAt: 1,
        },
      }).success,
    ).toBe(true);
  });
});
