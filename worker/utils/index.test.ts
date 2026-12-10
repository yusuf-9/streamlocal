import { describe, expect, it } from "vitest";
import CustomError from "../utility-types/error";
import { readJsonBody } from "./index";

describe("readJsonBody", () => {
  it("keeps the default request size limit", async () => {
    const request = new Request("https://example.com", {
      method: "POST",
      body: JSON.stringify({ value: "x".repeat(20_000) }),
    });

    await expect(readJsonBody(request)).rejects.toBeInstanceOf(CustomError);
  });

  it("can read an SDP request without a body size limit", async () => {
    const sdp = "v=0\r\n" + "a=x".repeat(150_000);
    const request = new Request("https://example.com", {
      method: "POST",
      body: JSON.stringify({ sessionDescription: { type: "offer", sdp } }),
    });

    await expect(readJsonBody(request, null)).resolves.toMatchObject({
      sessionDescription: { sdp },
    });
  });
});
