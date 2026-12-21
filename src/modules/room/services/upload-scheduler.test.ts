import { expect, it, vi } from "vitest";
import { UploadScheduler } from "./upload-scheduler";
it("publishes gaps only after they close and retains successful PUTs on recovery", async () => {
  const names = [
    "init.mp4",
    "captions.vtt",
    ...Array.from({ length: 5 }, (_, i) => "seg_00" + i + ".m4s"),
  ];
  const files = names.map((name) => ({
    name,
    duration: name.endsWith("m4s") ? 6 : 0,
    body: new Blob([name]),
  }));
  const puts: string[] = [];
  const playlists: string[] = [];
  let fail = true;
  let unblock = () => {};
  const paused = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  const job = new UploadScheduler(
    { files, playlist: "" },
    {
      concurrency: 4,
      retries: 0,
      roomId: "r",
      videoId: crypto.randomUUID(),
      origin: "https://app.test",
      authorize: async (m) => ({
        videoId: m.videoId,
        urls: Object.fromEntries(
          [...names, "playlist.m3u8"].map((n) => [n, n]),
        ),
        expiresAt: Date.now() + 90000,
      }),
      progress: async () => {},
      put: async (name, body) => {
        puts.push(name);
        if (name === "seg_001.m4s" && fail) await paused;
        if (name === "seg_004.m4s" && fail) throw new Error("offline");
        if (name === "playlist.m3u8") playlists.push(await body.text());
      },
    },
  );
  const first = job.run(new AbortController().signal);
  await vi.waitFor(() => expect(playlists).toHaveLength(1));
  expect(puts.slice(0, 6)).toEqual(names.slice(0, 6));
  expect(playlists[0]).toContain("EVENT");
  expect(playlists[0]).not.toContain("seg_002");
  unblock();
  await expect(first).rejects.toThrow();
  fail = false;
  await job.run(new AbortController().signal);
  expect(puts.filter((name) => name === "seg_001.m4s")).toHaveLength(1);
  expect(playlists.at(-1)).toContain("VOD");
  expect(playlists.at(-1)).toContain("#EXT-X-ENDLIST");
});

it("bounds retries, renews grants and retries lost progress without another successful PUT", async () => {
  const names = ["init.mp4", "seg_000.m4s", "playlist.m3u8"];
  const files = names
    .slice(0, 2)
    .map((name) => ({ name, body: new Blob([name]), duration: 2 }));
  const waits: number[] = [];
  const progress = vi
    .fn()
    .mockRejectedValueOnce("ack lost")
    .mockResolvedValue(undefined);
  const transferStats = vi.fn();
  let now = 0;
  let calls = 0;
  const puts: string[] = [];
  const job = new UploadScheduler(
    { files, playlist: "" },
    {
      concurrency: 4,
      retries: 3,
      transferStats,
      now: () => now,
      roomId: "room",
      videoId: crypto.randomUUID(),
      origin: "https://example.test",
      wait: async (n) => {
        waits.push(n);
      },
      progress,
      authorize: async (m) => ({
        videoId: m.videoId,
        urls: Object.fromEntries(names.map((n) => [n, n])),
        expiresAt: ++calls === 1 ? 0 : Date.now() + 300000,
      }),
      put: async (url) => {
        now += 2000;
        puts.push(url);
        if (url === names[1] && puts.length <= 5) throw "offline";
      },
    },
  );
  await expect(job.run(new AbortController().signal)).rejects.toBe("offline");
  const total = files[0].body.size + files[1].body.size;
  expect(transferStats).toHaveBeenLastCalledWith({
    sent: files[0].body.size,
    total,
    bytesPerSecond: files[0].body.size / 2,
  });
  expect(waits).toEqual([1000, 2000, 4000]);
  expect(calls).toBe(5);
  expect(progress).not.toHaveBeenCalled();
  await expect(job.run(new AbortController().signal)).rejects.toBe("ack lost");
  await job.run(new AbortController().signal);
  expect(puts.filter((p) => p === names[0])).toHaveLength(1);
  expect(puts.filter((p) => p === names[2])).toHaveLength(1);
  expect(progress).toHaveBeenCalledTimes(2);
  expect(transferStats).toHaveBeenCalledWith({
    sent: total,
    total,
    bytesPerSecond: files[1].body.size / 2,
  });
  expect(transferStats).toHaveBeenLastCalledWith({ sent: total, total });
});

it("stops at a lost connection before starting the next transfer", async () => {
  const ctrl = new AbortController();
  const puts: string[] = [];
  const names = ["init.mp4", "seg_000.m4s", "playlist.m3u8"];
  const job = new UploadScheduler(
    {
      playlist: "",
      files: names
        .slice(0, 2)
        .map((name) => ({ name, duration: 1, body: new Blob() })),
    },
    {
      roomId: "r",
      videoId: crypto.randomUUID(),
      origin: "https://app.test",
      concurrency: 4,
      retries: 3,
      authorize: async (m) => ({
        videoId: m.videoId,
        urls: Object.fromEntries(names.map((n) => [n, n])),
        expiresAt: Date.now() + 300000,
      }),
      put: async (name) => {
        puts.push(name);
        ctrl.abort();
      },
      progress: async () => {},
    },
  );
  await expect(job.run(ctrl.signal)).rejects.toMatchObject({
    name: "AbortError",
  });
  expect(puts).toEqual(["init.mp4"]);
  await job.run(new AbortController().signal);
  expect(puts).toEqual(names);
});

it("distinguishes invalid segments, unreachable storage and refused PUTs", async () => {
  const options = {
    roomId: "r",
    videoId: crypto.randomUUID(),
    origin: "https://app.test",
    concurrency: 1,
    retries: 0,
    progress: vi.fn(),
    authorize: vi.fn(),
  };
  expect(
    () => new UploadScheduler({ files: [], playlist: "" }, options),
  ).toThrow(/invalid segment list/);
  const job = new UploadScheduler(
    {
      playlist: "",
      files: ["init.mp4", "seg_000.m4s"].map((name) => ({
        name,
        body: new Blob(),
        duration: 1,
      })),
    },
    options,
  );
  options.authorize.mockResolvedValue({
    videoId: options.videoId,
    expiresAt: Date.now() + 60000,
    urls: { "init.mp4": "https://storage.invalid/private" },
  });
  const cause = new TypeError("private URL");
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockRejectedValueOnce(cause)
      .mockResolvedValueOnce(new Response(null, { status: 403 })),
  );
  try {
    await expect(job.run(new AbortController().signal)).rejects.toMatchObject({
      message: "The browser could not reach upload storage.",
      cause,
    });
    await expect(job.run(new AbortController().signal)).rejects.toThrow(
      "Storage rejected the upload (HTTP 403).",
    );
  } finally {
    vi.unstubAllGlobals();
  }
});
