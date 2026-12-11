import { describe, expect, it } from "vitest";
import {
  chatMessageSchema,
  createRoomRequestSchema,
  joinRoomRequestSchema,
  publicConfigSchema,
  roomStatusSchema,
} from "./schemas";

describe("REST contracts", () => {
  it("normalizes display names at the boundary", () => {
    const parsed = createRoomRequestSchema.parse({
      version: 1,
      displayName: "  Ada\u0000   Lovelace  ",
      turnstileToken: "challenge",
    });

    expect(parsed.displayName).toBe("Ada Lovelace");
  });

  it("rejects a display name made only of control characters", () => {
    expect(
      createRoomRequestSchema.safeParse({
        version: 1,
        displayName: "\u0000\u001f",
        turnstileToken: "challenge",
      }).success,
    ).toBe(false);
  });

  it("defaults an absent microphone flag to listener mode", () => {
    expect(
      joinRoomRequestSchema.parse({
        version: 1,
        displayName: "Sam",
        turnstileToken: "challenge",
      }).microphoneAvailable,
    ).toBe(false);
  });

  it("accepts a joined room status with a snapshot", () => {
    const result = roomStatusSchema.safeParse({
      version: 1,
      kind: "joined",
      snapshot: {
        roomId: "11111111-1111-4111-8111-111111111111",
        maxParticipants: 12,
        createdAt: 100,
        expiresAt: 200,
        hostParticipantId: "22222222-2222-4222-8222-222222222222",
        participants: [
          {
            id: "22222222-2222-4222-8222-222222222222",
            displayName: "Ada",
            role: "host",
            presence: "active",
            microphoneAvailable: null,
          },
        ],
        selfParticipantId: "22222222-2222-4222-8222-222222222222",
      },
    });

    expect(result.success).toBe(true);
    if (result.success && result.data.kind === "joined") {
      expect(result.data.snapshot.participants[0]).toMatchObject({
        audioSessionId: null,
        microphoneMuted: true,
        isSpeaking: false,
      });
    }
  });

  it("requires room counts for an open room and publishes the chat limit", () => {
    expect(
      roomStatusSchema.safeParse({
        version: 1,
        kind: "active",
        roomId: "11111111-1111-4111-8111-111111111111",
        expiresAt: 200,
        participantCount: 1,
      }).success,
    ).toBe(false);
    expect(
      publicConfigSchema.parse({
        version: 1,
        turnstileSiteKey: "site-key",
        maxParticipants: 12,
        maxUploadBytes: 2_147_483_648,
        roomTtlSeconds: 86_400,
        chatMaxLength: 2000,
        uploadStartBufferSeconds: 120,
        uploadLowWatermarkSeconds: 25,
        uploadResumeBufferSeconds: 120,
      }).chatMaxLength,
    ).toBe(2000);
    expect(
      chatMessageSchema.safeParse({
        id: "33333333-3333-4333-8333-333333333333",
        participantId: "22222222-2222-4222-8222-222222222222",
        displayName: "Ada",
        text: "a".repeat(4000),
        createdAt: 1,
      }).success,
    ).toBe(true);
    expect(
      chatMessageSchema.safeParse({
        id: "33333333-3333-4333-8333-333333333333",
        participantId: "22222222-2222-4222-8222-222222222222",
        displayName: "Ada",
        text: "a".repeat(4001),
        createdAt: 1,
      }).success,
    ).toBe(false);
  });
});
