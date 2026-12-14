import { createServer } from "node:http";
import { once } from "node:events";
import { expect, test } from "@playwright/test";

const room = "/room/9d6f7281-8ad3-4ecd-a2b5-8a01a73eab41";

test.beforeEach(async ({ context, baseURL }) => {
  await context.route("**/*", (route) =>
    route
      .request()
      .url()
      .startsWith(baseURL + "/") ||
    new URL(route.request().url()).hostname === "127.0.0.1"
      ? route.continue()
      : route.abort(),
  );
});

test("public pages are prerendered and hydrate, and the room shell renders client-side", async ({
  page,
  request,
}) => {
  const headings = {
    "/": "Watch together with Streamlocal",
    "/about": "About Streamlocal",
    "/privacy": "Privacy",
    "/terms": "Terms of use",
  };
  for (const [path, heading] of Object.entries(headings)) {
    const response = await request.get(path);
    expect(response.status()).toBe(200);
    expect(await response.text()).toContain(`<h1>${heading}</h1>`);
    await page.goto(path);
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
  }

  const initial = await request.get(room);
  expect(initial.status()).toBe(200);
  expect(initial.headers()["x-robots-tag"]).toBe("noindex");
  expect(await initial.text()).toContain('<div id="root"></div>');

  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.getByLabel("Room invitation").fill(room);
  await page.getByRole("button", { name: "Open room" }).click();
  await expect(page).toHaveURL(room);
  await expect(
    page.getByRole("heading", { name: "Join a room" }),
  ).toBeVisible();
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    "content",
    "noindex",
  );
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Join a room" }),
  ).toBeVisible();
  expect(errors).toEqual([]);
  for (const path of [
    "/api/rooms",
    "/api/config/public",
    "/api/health",
    "/media/legacy",
    "/playlists/legacy",
    "/rooms/legacy",
  ]) {
    expect((await request.get(path)).status()).toBe(404);
  }
});

test("persists only theme and keeps distinct browser contexts independent", async ({
  page,
  browser,
  baseURL,
}) => {
  await page.goto("/");
  await page.getByLabel("Theme").selectOption("dark");
  await page.reload();
  await expect(page.getByLabel("Theme")).toHaveValue("dark");
  expect(
    await page.evaluate(() => ({
      local: Object.keys(window.localStorage),
      session: Object.keys(window.sessionStorage),
    })),
  ).toEqual({ local: ["streamlocal.theme"], session: [] });

  const other = await browser.newContext({ baseURL });
  try {
    const separate = await other.newPage();
    await separate.goto(room);
    await expect(separate.getByLabel("Theme")).toHaveValue("system");
    expect(
      await separate.evaluate(() => [
        localStorage.length,
        sessionStorage.length,
      ]),
    ).toEqual([0, 0]);
  } finally {
    await other.close();
  }
});

test("browser strips the Authorization header after a cross-origin media redirect", async ({
  browser,
  baseURL,
}) => {
  // A loopback listener stands in for the storage origin allowed by CSP.
  const page = await browser.newPage({ bypassCSP: true });
  await page.goto("/");
  const workerUrl = `${baseURL}/api/rooms/fixture/videos/video/media/captions.vtt`;
  let receivedHeaders:
    Record<string, string | string[] | undefined> | undefined;
  const storage = createServer((request, response) => {
    receivedHeaders = request.headers;
    response.writeHead(200, { "Access-Control-Allow-Origin": "*" });
    response.end("WEBVTT");
  }).listen(0, "127.0.0.1");
  try {
    await once(storage, "listening");
    const address = storage.address();
    if (!address || typeof address === "string")
      throw new Error("Expected local HTTP listener");
    const storageUrl = `http://127.0.0.1:${address.port}/captions.vtt`;
    await page.route(workerUrl, async (route) => {
      expect(route.request().headers()["authorization"]).toBe("Bearer fixture");
      await route.fulfill({ status: 307, headers: { location: storageUrl } });
    });
    const result = await page.evaluate(
      (url) =>
        fetch(url, {
          headers: { Authorization: "Bearer fixture" },
          credentials: "omit",
        }).then((response) => response.text()),
      workerUrl,
    );
    expect(result).toBe("WEBVTT");
    expect(receivedHeaders).toBeDefined();
    expect(receivedHeaders?.authorization).toBeUndefined();
  } finally {
    await page.close();
    storage.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      storage.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
