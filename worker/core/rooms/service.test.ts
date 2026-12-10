import { describe, expect, it } from "vitest";
import RoomService from "./service";
import CustomError from "../../utility-types/error";
import { encodeCodedFailure } from "../../utility-types/coded-error";
import type { Env } from "../../types";

function namespace(
  methods: Record<string, () => Promise<unknown>>,
): Env["ROOMS"] {
  return {
    getByName: () => methods,
  } as unknown as Env["ROOMS"];
}

describe("RoomService coded errors", () => {
  it("rehydrates plain RPC failures from their coded payload", async () => {
    const rooms = new RoomService(
      namespace({
        join: async () => {
          throw new Error(
            encodeCodedFailure({
              status: 409,
              code: "ROOM_FULL",
              message: "This room has reached its 12 participant limit.",
            }),
          );
        },
        getStatus: async () => {
          throw new Error(
            encodeCodedFailure({
              status: 410,
              code: "ROOM_EXPIRED",
              message: "This room link has expired.",
            }),
          );
        },
      }),
    );

    await expect(rooms.join("room", "Sam", 1)).rejects.toMatchObject({
      statusCode: 409,
      code: "ROOM_FULL",
      detail: "This room has reached its 12 participant limit.",
    });
    await expect(rooms.join("room", "Sam", 1)).rejects.toBeInstanceOf(
      CustomError,
    );
    await expect(rooms.status("room", 1)).rejects.toMatchObject({
      statusCode: 410,
      code: "ROOM_EXPIRED",
      detail: "This room link has expired.",
    });
  });

  it("leaves ordinary error messages unmapped", async () => {
    const rooms = new RoomService(
      namespace({
        join: async () => {
          throw new Error("This room link has expired.");
        },
      }),
    );

    await expect(rooms.join("room", "Sam", 1)).rejects.toThrow(
      "This room link has expired.",
    );
    await expect(rooms.join("room", "Sam", 1)).rejects.not.toBeInstanceOf(
      CustomError,
    );
  });
});
