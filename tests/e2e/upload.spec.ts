import { createServer } from "node:http";
import {
  devices,
  expect,
  test,
  type BrowserContext,
  type Page,
} from "@playwright/test";

async function mockChallenge(
  context: BrowserContext,
  origin: string,
): Promise<void> {
  await context.route("**/*", (route) =>
    route
      .request()
      .url()
      .startsWith(origin + "/")
      ? route.continue()
      : route.abort(),
  );
  await context.addInitScript(() => {
    Object.assign(window, {
      turnstile: {
        render: (
          _container: HTMLElement,
          options: { callback: (token: string) => void },
        ) => {
          queueMicrotask(() => options.callback("local-browser-challenge"));
          return "fixture-widget";
        },
        remove: () => undefined,
      },
    });
  });
}

async function admit(
  page: Page,
  name: string,
  action: "Create room" | "Join room",
): Promise<void> {
  if (action === "Create room")
    await page.getByLabel("Room name").fill("Movie night");
  await page.getByRole("textbox", { name: "Display name" }).fill(name);
  await page.getByRole("button", { name: action }).click();
}
test("a silent source is stream-copied in the local WASM worker before any R2 PUT", async ({
  page,
  context,
  baseURL,
}) => {
  if (!baseURL) throw new Error("No origin");
  await mockChallenge(context, baseURL);
  const puts: string[] = [];
  let playlist = "";
  await page.route(
    "https://fixture.r2.cloudflarestorage.com/**",
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const name = url.pathname.split("/").at(-1)!;
      expect(req.method()).toBe("PUT");
      expect(req.headers()["if-match"]).toBeUndefined();
      expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("host");
      puts.push(name);
      if (name === "playlist.m3u8") playlist = req.postData() ?? "";
      await route.fulfill({
        status: 200,
        headers: { "Access-Control-Allow-Origin": "*" },
      });
    },
  );
  await page.goto("/");
  await admit(page, "Ada", "Create room");
  await page
    .getByLabel("Choose video")
    .setInputFiles("tests/e2e/fixtures/silent.mp4");
  await expect(page.getByRole("button", { name: "Start upload" })).toBeEnabled({
    timeout: 15000,
  });
  expect(puts).toEqual([]);
  await page.getByRole("button", { name: "Start upload" }).click();
  await expect(page.getByText("Uploaded", { exact: true })).toBeVisible({
    timeout: 15000,
  });
  expect(puts).toEqual(["init.mp4", "seg_000.m4s", "playlist.m3u8"]);
  expect(playlist).toContain("#EXT-X-ENDLIST");
  expect(playlist).toContain(baseURL + "/api/rooms/");
  expect(playlist).not.toContain("?");
});

for (const fixture of [
  "tracks.mkv",
  "vp9.webm",
  "sound.mov",
  "av1.mp4",
  "hevc.mp4",
]) {
  test(
    "checks browser playback and WASM compatibility for " + fixture,
    async ({ context, page, baseURL }) => {
      if (!baseURL) throw new Error("No origin");
      await mockChallenge(context, baseURL);
      const objects = new Map<string, Buffer>();
      await page.route(
        "https://fixture.r2.cloudflarestorage.com/**",
        async (route) => {
          const name = new URL(route.request().url()).pathname
            .split("/")
            .at(-1)!;
          objects.set(name, route.request().postDataBuffer()!);
          await route.fulfill({
            status: 200,
            headers: { "Access-Control-Allow-Origin": "*" },
          });
        },
      );
      await page.goto("/");
      await admit(page, "Ada", "Create room");
      await page
        .getByLabel("Choose video")
        .setInputFiles("tests/e2e/fixtures/" + fixture);
      if (fixture === "tracks.mkv") {
        await expect(page.getByLabel("audio track")).toHaveValue("2");
        await page.getByLabel("subtitle track").selectOption("3");
      }
      await page
        .getByRole("button", { name: "Start upload" })
        .click({ timeout: 4000 });
      if (
        fixture === "hevc.mp4" &&
        !(await page.evaluate(() =>
          MediaSource.isTypeSupported('video/mp4; codecs="hvc1.1.6.L93.B0"'),
        ))
      ) {
        await expect(
          page.getByText(/cannot play the selected codecs/),
        ).toBeVisible();
        expect(objects.size).toBe(0);
        return;
      }
      await expect(page.getByText("Uploaded", { exact: true })).toBeVisible({
        timeout: 7000,
      });
      if (fixture === "tracks.mkv")
        expect(objects.get("captions.vtt")?.toString()).toContain("Hello");
      const bytes = Buffer.concat([
        objects.get("init.mp4")!,
        objects.get("seg_000.m4s")!,
      ]);
      const decoded = await page.evaluate(
        (data) =>
          new Promise<boolean>((resolve) => {
            const player = document.createElement("video");
            player.onloadeddata = () =>
              resolve(player.videoWidth === 160 && player.videoHeight === 90);
            player.onerror = () => resolve(false);
            player.src = URL.createObjectURL(
              new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], {
                type: "video/mp4",
              }),
            );
          }),
        bytes.toString("base64"),
      );
      expect(decoded).toBe(true);
    },
  );
}

test("host may back out of discard before aborting a pending upload", async ({
  page,
  context,
  baseURL,
}) => {
  if (!baseURL) throw new Error("No origin");
  await mockChallenge(context, baseURL);
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    "https://fixture.r2.cloudflarestorage.com/**",
    async (route) => {
      await pending;
      await route.abort();
    },
  );
  try {
    await page.goto("/");
    await admit(page, "Ada", "Create room");
    await page
      .getByLabel("Choose video")
      .setInputFiles("tests/e2e/fixtures/silent.mp4");
    await page.getByRole("button", { name: "Start upload" }).click();
    await expect(page.getByText("Uploading", { exact: true })).toBeVisible();
    const upload = page.getByRole("region", { name: "Video upload status" });
    await expect(upload.getByRole("progressbar")).toBeVisible();

    await page.getByRole("button", { name: "Discard upload" }).click();
    await expect(
      page.getByRole("dialog").getByRole("button", { name: "Keep video" }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("button", { name: "Discard upload" }),
    ).toBeFocused();
    await page.getByRole("button", { name: "Discard upload" }).click();
    await page.getByRole("button", { name: "Keep video" }).click();
    await expect(page.getByText("Uploading", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Discard upload" }).click();
    await page.getByRole("button", { name: "Confirm discard" }).click();
    await expect(upload).toHaveCount(0);
    await page
      .getByLabel("Choose video")
      .setInputFiles("tests/e2e/fixtures/silent.mp4");
    await page.getByRole("button", { name: "Start upload" }).click();
    await expect(page.getByText("Uploading", { exact: true })).toBeVisible();
  } finally {
    release();
  }
});

test("reconciles a lost progress acknowledgement without sending successful objects again", async ({
  page,
  context,
  baseURL,
}) => {
  if (!baseURL) throw new Error("No origin");
  await mockChallenge(context, baseURL);
  let disconnected = false;
  let sockets = 0;
  await page.routeWebSocket("**/api/rooms/*/ws", (socket) => {
    sockets++;
    const server = socket.connectToServer();
    server.onMessage((frame) => {
      const { type } = JSON.parse(String(frame)) as { type: string };
      if (type === "upload.progress.accepted" && !disconnected) {
        disconnected = true;
        void server.close();
        void socket.close();
        return;
      }
      socket.send(frame);
    });
  });
  const puts: string[] = [];
  await page.route(
    "https://fixture.r2.cloudflarestorage.com/**",
    async (route) => {
      puts.push(new URL(route.request().url()).pathname.split("/").at(-1)!);
      await route.fulfill({
        status: 200,
        headers: { "Access-Control-Allow-Origin": "*" },
      });
    },
  );
  await page.goto("/");
  await admit(page, "Ada", "Create room");
  await page
    .getByLabel("Choose video")
    .setInputFiles("tests/e2e/fixtures/silent.mp4");
  await page.getByRole("button", { name: "Start upload" }).click();
  await expect(page.getByText("Uploaded", { exact: true })).toBeVisible({
    timeout: 12000,
  });
  expect(disconnected).toBe(true);
  expect(sockets).toBeGreaterThanOrEqual(2);
  expect(puts).toEqual(["init.mp4", "seg_000.m4s", "playlist.m3u8"]);
});

test.describe("local media origin", () => {
  // The loopback listener substitutes for the storage origin allowed by CSP.
  test.use({ bypassCSP: true });
  test("playback stays local until sync and captions use authenticated redirects", async ({
    browser,
    context,
    page,
    baseURL,
  }) => {
    if (!baseURL) throw new Error("Missing origin");
    const viewer = await browser.newContext({ bypassCSP: true });
    const guest = await viewer.newPage();
    const objects = new Map<string, Buffer>();
    const requests: string[] = [];
    let workerPlaylists = 0;
    page.on("response", (response) => {
      if (
        response.url().startsWith(baseURL + "/api/rooms/") &&
        response.url().endsWith("/playlist.m3u8") &&
        response.status() === 307
      )
        workerPlaylists++;
    });
    let leaked = false;
    let failCaptions = false;
    const server = createServer((req, res) => {
      const name = req.url!.split("/").at(-1)!;
      requests.push(name);
      if (req.headers.authorization) leaked = true;
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader(
        "Content-Type",
        name.endsWith("m3u8")
          ? "application/vnd.apple.mpegurl"
          : name.endsWith("vtt")
            ? "text/vtt"
            : "video/mp4",
      );
      if (!objects.has(name) || (failCaptions && name === "captions.vtt"))
        res.statusCode = 404;
      // The first GET observes the last EVENT revision. Its refresh must return
      // to the Worker, even though HLS.js follows the redirect to this origin.
      if (
        name === "playlist.m3u8" &&
        requests.filter((item) => item === name).length === 1
      ) {
        res.end(
          objects
            .get(name)
            ?.toString()
            .replace("TYPE:VOD", "TYPE:EVENT")
            .replace("#EXT-X-ENDLIST", ""),
        );
      } else res.end(objects.get(name));
    });
    await new Promise<void>((resolve) =>
      server.listen(4174, "127.0.0.1", resolve),
    );
    try {
      for (const c of [context, viewer]) {
        await mockChallenge(c, baseURL);
        await c.route("http://127.0.0.1:4174/**", (route) => route.continue());
      }
      await page.route(
        "https://fixture.r2.cloudflarestorage.com/**",
        async (route) => {
          const req = route.request();
          objects.set(
            new URL(req.url()).pathname.split("/").at(-1)!,
            req.postDataBuffer()!,
          );
          await route.fulfill({
            status: 200,
            headers: { "Access-Control-Allow-Origin": "*" },
          });
        },
      );
      await page.goto("/");
      await admit(page, "Ada", "Create room");
      await page
        .getByLabel("Choose video")
        .setInputFiles("tests/e2e/fixtures/tracks.mkv");
      await page.getByLabel("subtitle track").selectOption("3");
      await page.getByRole("button", { name: "Start upload" }).click();
      const button = (p: Page, name: string) =>
        p.getByRole("button", { name, exact: true });
      const time = (p: Page) =>
        p.locator("video").evaluate((v: HTMLVideoElement) => v.currentTime);
      await expect
        .poll(() =>
          page.locator("video").evaluate((v: HTMLVideoElement) => v.videoWidth),
        )
        .toBe(160);
      await expect
        .poll(() => workerPlaylists, { timeout: 10_000 })
        .toBeGreaterThanOrEqual(2);
      await expect(page.locator(".participant-list")).toContainText("ended", {
        timeout: 10_000,
      });
      let disconnect = () => {};
      let connections = 0;
      await guest.routeWebSocket("**/api/rooms/*/ws", (socket) => {
        connections++;
        const server = socket.connectToServer();
        disconnect = () => {
          void server.close();
          void socket.close();
        };
      });
      await guest.goto(page.url());
      await admit(guest, "Bea", "Join room");
      await expect(button(guest, "Sync with host")).toBeVisible();
      await expect
        .poll(() =>
          guest
            .locator("video")
            .evaluate((v: HTMLVideoElement) => v.videoWidth),
        )
        .toBe(160);
      expect(await time(guest)).toBe(0);
      const volume = guest.getByRole("slider", { name: "volume", exact: true });
      await expect(volume).toHaveAttribute("aria-valuetext", "100%");
      await volume.press("ArrowLeft");
      await expect(volume).not.toHaveAttribute("aria-valuetext", "100%");
      expect(
        await guest.evaluate(() =>
          Object.keys(localStorage).filter((key) =>
            key.startsWith("media-chrome"),
          ),
        ),
      ).toEqual([]);
      const expectOverlay = async () => {
        const frame = await guest.locator(".video-player").boundingBox();
        const toolbar = await guest.locator(".video-controls").boundingBox();
        expect(frame!.y + frame!.height).toBeCloseTo(
          toolbar!.y + toolbar!.height,
          0,
        );
        expect(await guest.locator("video").boundingBox()).toEqual(frame);
      };
      await guest.setViewportSize({ width: 360, height: 800 });
      await expectOverlay();
      const seek = guest.getByRole("slider", { name: "Seek" });
      await seek.hover();
      await expect(guest.locator(".video-seek span")).toHaveText("00:01");
      expect(await time(guest)).toBe(0);
      await seek.press("Home");
      await seek.press("PageUp");
      await button(guest, "Subtitles").click();
      const cue = guest.locator(".video-captions");
      await expect(cue).toHaveText("Hello");
      await expectOverlay();
      const captionBounds = await cue.boundingBox();
      const seekBounds = await seek.boundingBox();
      expect(captionBounds!.y + captionBounds!.height).toBeLessThanOrEqual(
        seekBounds!.y,
      );
      await button(guest, "Subtitles").click();
      await expect(cue).toHaveCount(0);
      await guest.setViewportSize({ width: 844, height: 390 });
      await button(guest, "Fullscreen").click();
      await expect(button(guest, "Exit fullscreen")).toBeVisible();
      const fullscreen = guest.locator(":fullscreen");
      await expect(
        fullscreen.getByRole("slider", { name: "Seek" }),
      ).toBeVisible();
      await expect(
        fullscreen.getByRole("button", { name: "Sync with host" }),
      ).toBeVisible();
      await expect
        .poll(() =>
          fullscreen.evaluate((frame) => {
            const bounds = frame.getBoundingClientRect();
            return bounds.width === innerWidth && bounds.height === innerHeight;
          }),
        )
        .toBe(true);
      await expect(
        fullscreen.getByRole("heading", { name: "Now watching" }),
      ).toHaveCount(0);
      await expect(
        fullscreen.locator(
          ".upload-panel, .room-sidebar, .room-header, .video-status",
        ),
      ).toHaveCount(0);
      const bounds = await guest.locator("video").boundingBox();
      await button(guest, "Subtitles").click();
      await expect(guest.locator("track")).toHaveCount(1);
      await expect(cue).toHaveText("Hello");
      const visibleCue = await cue.boundingBox();
      await expectOverlay();
      expect(await guest.locator("video").boundingBox()).toEqual(bounds);
      const controls = fullscreen.locator(".video-controls");
      await expect(controls).toHaveCSS("opacity", "0");
      await expectOverlay();
      expect(await guest.locator("video").boundingBox()).toEqual(bounds);
      expect((await cue.boundingBox())!.y).toBeGreaterThan(visibleCue!.y);
      await guest.mouse.move(100, 100);
      await expect(controls).toHaveCSS("opacity", "1");
      await button(guest, "Subtitles").click();
      await fullscreen.focus();
      await expect(controls).toHaveCSS("opacity", "1");
      await guest.keyboard.press("Tab");
      await expect(
        fullscreen.getByRole("slider", { name: "Seek" }),
      ).toBeFocused();
      const videoSurface = fullscreen.locator("video");
      await videoSurface.click();
      await expect(button(guest, "Pause")).toBeVisible();
      await videoSurface.click();
      await expect(button(guest, "Play")).toBeVisible();
      await button(guest, "Exit fullscreen").click();
      await expect(fullscreen).toHaveCount(0);
      await guest.setViewportSize({ width: 1280, height: 720 });

      await button(page, "Play").click();
      await expect(button(guest, "Pause")).toBeVisible();
      await button(page, "Pause").click();
      await expect(button(page, "Play")).toBeVisible();
      await expect(guest.locator(".participant-list")).toContainText(
        /paused.*paused/,
      );
      await expect(button(guest, "Play")).toBeVisible();
      await guest.getByLabel("Seek", { exact: true }).press("End");
      await expect.poll(() => time(guest)).toBeGreaterThan(1.5);
      expect(await time(page)).toBeLessThan(1.5);
      await button(guest, "Sync with host").click();
      await expect.poll(() => time(guest)).toBeLessThan(1.5);
      await button(guest, "Subtitles").click();
      await expect
        .poll(() =>
          guest
            .locator("video")
            .evaluate((v: HTMLVideoElement) => v.textTracks[0]?.cues?.length),
        )
        .toBeGreaterThan(0);
      await button(guest, "Subtitles").click();
      await expect(guest.locator("track")).toHaveCount(0);
      failCaptions = true;
      await button(guest, "Subtitles").click();
      await expect(guest.getByText(/Subtitles unavailable/)).toBeVisible();
      await expect(button(guest, "Play")).toBeVisible();
      expect(requests).toEqual(
        expect.arrayContaining([
          "playlist.m3u8",
          "init.mp4",
          "seg_000.m4s",
          "captions.vtt",
        ]),
      );
      await guest.getByLabel("Seek", { exact: true }).press("End");
      await expect.poll(() => time(guest)).toBeGreaterThan(1.5);
      disconnect();
      await expect.poll(() => connections).toBeGreaterThan(1);
      await expect.poll(() => time(guest)).toBeLessThan(1.5);
      await expect(button(guest, "Play")).toBeVisible();
      expect(leaked).toBe(false);
    } finally {
      await viewer.close();
      server.close();
    }
  });
});

test.describe("touch fullscreen", () => {
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } =
    devices["Pixel 7"];
  test.use({
    viewport,
    userAgent,
    deviceScaleFactor,
    isMobile,
    hasTouch,
    bypassCSP: true,
  });
  test("idle controls hide on touch devices", async ({
    context,
    page,
    baseURL,
  }) => {
    if (!baseURL) throw new Error("Missing origin");
    const objects = new Map<string, Buffer>();
    const server = createServer((req, res) => {
      const name = req.url!.split("/").at(-1)!;
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader(
        "Content-Type",
        name.endsWith(".m3u8") ? "application/vnd.apple.mpegurl" : "video/mp4",
      );
      res.end(objects.get(name));
    });
    await new Promise<void>((resolve) =>
      server.listen(4174, "127.0.0.1", resolve),
    );
    try {
      await mockChallenge(context, baseURL);
      await context.route("http://127.0.0.1:4174/**", (route) =>
        route.continue(),
      );
      await page.route(
        "https://fixture.r2.cloudflarestorage.com/**",
        async (route) => {
          const req = route.request();
          objects.set(
            new URL(req.url()).pathname.split("/").at(-1)!,
            req.postDataBuffer()!,
          );
          await route.fulfill({
            status: 200,
            headers: { "Access-Control-Allow-Origin": "*" },
          });
        },
      );
      await page.goto("/");
      await admit(page, "Ada", "Create room");
      await page
        .getByLabel("Choose video")
        .setInputFiles("tests/e2e/fixtures/idle.mp4");
      await page.getByRole("button", { name: "Start upload" }).click();
      await expect(page.getByText("Uploaded", { exact: true })).toBeVisible({
        timeout: 15000,
      });
      await expect
        .poll(() =>
          page.locator("video").evaluate((v: HTMLVideoElement) => v.videoWidth),
        )
        .toBe(160);
      const pause = page.getByRole("button", { name: "Pause" });
      if (!(await pause.isVisible()))
        await page.getByRole("button", { name: "Play" }).tap();
      await expect(pause).toBeVisible();
      const inlineControls = page.locator(".video-controls");
      await expect(inlineControls).toHaveCSS("opacity", "0", { timeout: 5000 });
      await page.locator("video").tap();
      await expect(inlineControls).toHaveCSS("opacity", "1");
      await page.getByRole("button", { name: "Fullscreen" }).tap();
      await expect(
        page.getByRole("button", { name: "Exit fullscreen" }),
      ).toBeVisible();
      const controls = page.locator(":fullscreen .video-controls");
      await expect(controls).toHaveCSS("opacity", "0", { timeout: 5000 });
      await page.locator(":fullscreen video").tap();
      await expect(controls).toHaveCSS("opacity", "1");
    } finally {
      server.close();
    }
  });
});

test("a fatal HLS error shows the same reference stored by the Worker", async ({
  page,
  context,
  baseURL,
}) => {
  if (!baseURL) throw new Error("No origin");
  await mockChallenge(context, baseURL);
  await page.route("https://fixture.r2.cloudflarestorage.com/**", (route) =>
    route.fulfill({
      status: 200,
      headers: { "Access-Control-Allow-Origin": "*" },
    }),
  );
  await page.route("**/media/playlist.m3u8", (route) =>
    route.fulfill({ status: 403, body: "private response" }),
  );
  await page.goto("/");
  await admit(page, "Ada", "Create room");
  await page
    .getByLabel("Choose video")
    .setInputFiles("tests/e2e/fixtures/silent.mp4");
  const delivery = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/client-errors") &&
      response.request().postDataJSON().operation === "hls",
  );
  await page.getByRole("button", { name: "Start upload" }).click();
  const response = await delivery;
  expect(response.status()).toBe(204);
  const event = response.request().postDataJSON();
  expect(event.rawError).toMatchObject({
    fatal: true,
    type: "networkError",
    details: "manifestLoadError",
    response: { code: 403 },
  });
  expect(JSON.stringify(event)).not.toMatch(
    /private response|playlist\.m3u8|Bearer|https?:/,
  );
  await expect(page.getByRole("alert")).toContainText(
    "playlist could not load (HTTP 403)",
  );
  await expect(page.getByRole("alert")).toContainText(
    "Error code: " + event.id,
  );
});
