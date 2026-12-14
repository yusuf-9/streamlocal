import { expect, test, vi } from "vitest";
import { createMediaHeaderSetup, fetchCaptions } from "./hls-session";

const origin = "https://app.invalid";
const path = "/api/rooms/room/videos/video/media/captions.vtt";

test("attaches Bearer only to same-origin Worker media", () => {
  const setRequestHeader = vi.fn();
  const setup = createMediaHeaderSetup(origin, () => "fixture");
  setup({ setRequestHeader }, path);
  setup({ setRequestHeader }, "https://media.invalid" + path);
  setup({ setRequestHeader }, "/media/legacy");
  expect(setRequestHeader.mock.calls).toEqual([
    ["Authorization", "Bearer fixture"],
  ]);
});

test("fetches captions through Bearer and revokes the local object URL", async () => {
  const fetcher = vi.fn<typeof fetch>(async () => new Response("WEBVTT"));
  const objectUrls = {
    createObjectURL: vi.fn(() => "blob:local"),
    revokeObjectURL: vi.fn(),
  };
  const captions = await fetchCaptions(path, "fixture", {
    fetcher,
    objectUrls,
    origin,
  });
  expect(fetcher).toHaveBeenCalledWith(
    new URL(path, origin),
    expect.objectContaining({
      headers: { Authorization: "Bearer fixture" },
      credentials: "omit",
      redirect: "follow",
    }),
  );
  expect(captions?.url).toBe("blob:local");
  captions?.dispose();
  expect(objectUrls.revokeObjectURL).toHaveBeenCalledWith("blob:local");
  expect(
    await fetchCaptions("https://media.invalid" + path, "fixture", {
      fetcher,
      objectUrls,
      origin,
    }),
  ).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(1);
});
