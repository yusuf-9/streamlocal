import { describe, expect, it } from "vitest";
import { decodeCodedFailure, encodeCodedFailure } from "./coded-error";

describe("coded failure transport", () => {
  it("parses a status, code, and message and rejects a partial payload", () => {
    const encoded = encodeCodedFailure({
      status: 404,
      code: "ROOM_NOT_FOUND",
      message: "This room link is invalid.",
    });
    expect(decodeCodedFailure(encoded)).toEqual({
      status: 404,
      code: "ROOM_NOT_FOUND",
      message: "This room link is invalid.",
    });
    expect(decodeCodedFailure("slerr:v1:{}")).toBeNull();
    expect(decodeCodedFailure("not-coded")).toBeNull();
  });
});
