import { describe, expect, it } from "vitest";
import {
  createRoomRequestSchema,
  joinRoomRequestSchema,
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
      })
        .microphoneAvailable,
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
  });
});
