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
    "/": "Play your video together.",
    "/about": "About Streamlocal",
    "/privacy": "Privacy",
    "/terms": "Terms of use",
  };
  for (const [path, heading] of Object.entries(headings)) {
    const response = await request.get(path);
    expect(response.status()).toBe(200);
    const renderedHeading = /<h1(?: [^>]*)?>(.*?)<\/h1>/.exec(
      await response.text(),
    )?.[1];
    expect(renderedHeading?.replace(/<[^>]+>/g, "").trim()).toBe(heading);
    await page.goto(path);
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
    const navigation = page.getByRole("navigation", {
      name: "Main navigation",
    });
    await expect(
      navigation.getByRole("button", {
        name: "Theme: System. Switch to light",
      }),
    ).toBeVisible();
    await expect(navigation.getByRole("combobox")).toHaveCount(0);
  }

  const initial = await request.get(room);
  expect(initial.status()).toBe(200);
  expect(initial.headers()["x-robots-tag"]).toBe("noindex");
  expect(await initial.text()).toContain('<div id="root"></div>');

  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.route("**/api/rooms/*/invitation", (route) =>
    route.fulfill({ json: { name: "Movie night" } }),
  );
  await page.getByRole("button", { name: "Join room" }).click();
  await page.getByLabel("Room invitation").fill(room);
  await page.getByRole("button", { name: "Open invitation" }).click();
  await expect(page).toHaveURL(room);
  await expect(
    page.getByRole("heading", { name: "Movie night" }),
  ).toBeVisible();
  await expect(
    page.getByText(
      /watch the host’s local video together, with no quality loss/,
    ),
  ).toBeVisible();
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    "content",
    "noindex",
  );
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Movie night" }),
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
  const theme = page.getByRole("button", { name: /^Theme:/ });
  await theme.press("Space");
  await expect(theme).toHaveAccessibleName("Theme: Light. Switch to dark");
  await expect(theme).toBeFocused();
  await theme.press("Enter");
  await expect(theme).toHaveAccessibleName("Theme: Dark. Switch to system");
  await expect(
    page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "Streamlocal on GitHub" }),
  ).toBeVisible();
  await page
    .locator(".public-footer")
    .getByRole("link", { name: "About" })
    .click();
  await expect(page).toHaveURL("/about");
  await page.reload();
  await expect(theme).toHaveAccessibleName("Theme: Dark. Switch to system");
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
    await expect(
      separate.getByRole("button", { name: /^Theme: System/ }),
    ).toBeVisible();
    expect(
      await separate.evaluate(() => [
        localStorage.length,
        sessionStorage.length,
      ]),
    ).toEqual([0, 0]);
  } finally {
    await other.close();
  }
  await theme.press("Enter");
  await expect(theme).toHaveAccessibleName("Theme: System. Switch to light");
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

test("public copy, metadata and focus follow navigation under reduced motion", async ({
  page,
}) => {
  const violations: string[] = [];
  await page.exposeFunction("recordPolicyViolation", (directive: string) => {
    violations.push(directive);
  });
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      const report = Reflect.get(window, "recordPolicyViolation");
      void report(event.effectiveDirective);
    });
  });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  const response = await page.goto("/");
  expect(response?.headers()["content-security-policy"]).toContain(
    "form-action 'self'",
  );
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
  await expect(
    page.getByText("Stream local video with no quality loss"),
  ).toBeVisible();
  await expect(
    page.getByText(/Watch a video from your own device with friends/),
  ).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("link", { name: "Streamlocal", exact: true }),
  ).toHaveCSS("outline-style", "solid");
  await page.getByRole("button", { name: "Join room" }).click();
  await expect(page.getByRole("button", { name: "Open invitation" })).toHaveCSS(
    "transition-duration",
    "0s",
  );
  for (const [name, copy] of [
    ["About", "MIT"],
    ["Privacy", "deletion"],
    ["Terms", "harass"],
  ]) {
    await page.getByRole("link", { name, exact: true }).last().click();
    await expect(page.getByRole("main")).toContainText(copy);
    await expect(page.locator('meta[name="description"]')).not.toHaveAttribute(
      "content",
      "Share a local video in a private watch party.",
    );
  }
  expect(violations).toEqual([]);
});

test("landing adapts the reference composition across screen sizes and themes", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await expect(
    page.getByRole("img", {
      name: "Three friends on a couch facing a video screen",
    }),
  ).toBeVisible();
  await expect(page.locator("html")).toHaveCSS(
    "background-color",
    "rgb(16, 23, 19)",
  );
  const story = page.locator(".landing-story");
  const entry = page.locator(".landing-entry");
  const desktopStory = (await story.boundingBox())!;
  expect((await entry.boundingBox())!.x).toBeGreaterThanOrEqual(
    desktopStory.x + desktopStory.width,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  const mobileStory = (await story.boundingBox())!;
  expect((await entry.boundingBox())!.y).toBeGreaterThanOrEqual(
    mobileStory.y + mobileStory.height,
  );
  await page
    .getByRole("button", { name: "Theme: System. Switch to light" })
    .click();
  await expect(page.locator("html")).toHaveCSS("color-scheme", "light");
});
