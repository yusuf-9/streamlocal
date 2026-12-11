import { describe, expect, it } from "vitest";
import { signedR2Url } from "./r2-signer";

const input = {
  accountId: "account",
  bucketName: "streamlocal-development-media",
  accessKeyId: "access-key",
  secretAccessKey: "secret-key",
  key: "rooms/room/videos/video/init.mp4",
  expiresSeconds: 90,
  now: new Date("2026-01-02T03:04:05.000Z"),
};

describe("private R2 signer", () => {
  it("signs a short-lived GET against the R2 S3 host", async () => {
    const url = new URL(
      await signedR2Url({ ...input, method: "GET", contentType: "" }),
    );

    expect(url.hostname).toBe("account.r2.cloudflarestorage.com");
    expect(url.hostname.includes("r2.dev")).toBe(false);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("90");
    expect(url.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);
    expect(url.pathname).toContain("/init.mp4");
  });

  it("changes the signature when the method or content type changes", async () => {
    const getUrl = await signedR2Url({
      ...input,
      method: "GET",
      contentType: "",
    });
    const putUrl = await signedR2Url({
      ...input,
      method: "PUT",
      contentType: "video/mp4",
      expiresSeconds: 3600,
    });

    expect(putUrl).not.toBe(getUrl);
    expect(new URL(putUrl).searchParams.get("X-Amz-Expires")).toBe("3600");
    expect(new URL(putUrl).searchParams.get("X-Amz-SignedHeaders")).toBe(
      "content-type;host",
    );
  });
});
