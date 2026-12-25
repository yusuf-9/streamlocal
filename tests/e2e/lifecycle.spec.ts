import { expect, test, type BrowserContext, type Page } from "@playwright/test";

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

async function expectToastHue(
  page: Page,
  type: "error" | "warning" | "success" | "info",
  minHue: number,
  maxHue: number,
): Promise<void> {
  const toast = page.locator(`[data-sonner-toast][data-type='${type}']`);
  await expect(toast).toBeVisible();
  const hue = await toast.evaluate((element) => {
    const color = getComputedStyle(element).backgroundColor;
    const channels = color.match(/\d+(\.\d+)?/g)?.map(Number);
    if (!channels || channels.length < 3)
      throw new Error(`Expected an RGB toast background, received ${color}.`);
    const [red, green, blue] = channels.map((channel) => channel / 255);
    const max = Math.max(red, green, blue);
    const min = Math.min(red, green, blue);
    const delta = max - min;
    if (delta === 0) return 0;
    if (max === red)
      return ((green - blue) / delta) * 60 + (green < blue ? 360 : 0);
    if (max === green) return ((blue - red) / delta) * 60 + 120;
    return ((red - green) / delta) * 60 + 240;
  });
  expect(hue).toBeGreaterThan(minHue);
  expect(hue).toBeLessThan(maxHue);
}

test("creates and shares a room, recovers connection, transfers ownership and closes the room", async ({
  browser,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Expected a loopback origin.");
  const hostContext = await browser.newContext({
    baseURL,
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const viewerContext = await browser.newContext({
    baseURL,
    viewport: { width: 390, height: 844 },
  });
  const freshContext = await browser.newContext({ baseURL });
  try {
    await Promise.all(
      [hostContext, viewerContext, freshContext].map((context) =>
        mockChallenge(context, baseURL),
      ),
    );
    const host = await hostContext.newPage();
    const viewer = await viewerContext.newPage();
    const fresh = await freshContext.newPage();
    await host.goto("/");
    await admit(host, "Ada", "Create room");
    await expect(
      host.getByRole("heading", { name: "Participants (1/20)" }),
    ).toBeVisible();
    await expect(
      host.getByRole("heading", { name: "Upload a video to stream" }),
    ).toBeVisible();
    await expect(
      host.getByText("Upload a video file from your device to stream it here."),
    ).toBeVisible();
    await host.getByRole("button", { name: "Copy invitation" }).click();
    await expect(host.getByText("Invitation copied")).toBeVisible();
    await expectToastHue(host, "success", 80, 170);
    const invitation = await host.evaluate(() =>
      navigator.clipboard.readText(),
    );
    expect(invitation).toBe(host.url());
    expect(new URL(invitation).search).toBe("");
    await expect(
      host.locator(".room-header").getByText("Room information"),
    ).toHaveCount(0);
    const headerDates = host.locator(".room-heading .room-dates");
    await expect(
      headerDates.getByText("Created", { exact: true }),
    ).toBeVisible();
    await expect(
      headerDates.getByText("Expires", { exact: true }),
    ).toBeVisible();
    await expect(headerDates.locator("time")).toHaveCount(2);
    const theme = host.getByRole("button", { name: /^Theme:/ });
    await expect(theme).toHaveAccessibleName(/Theme: System/);
    await theme.press("Space");
    await expect(host.locator("html")).toHaveCSS("color-scheme", "light");
    const waiting = host.locator(".room-media-waiting .upload-stage");
    await expect(waiting).toHaveCSS("background-color", "rgb(229, 238, 225)");
    await expect(theme).toBeFocused();
    await theme.press("Enter");
    await expect(host.locator("html")).toHaveCSS("color-scheme", "dark");
    await expect(waiting).toHaveCSS("background-color", "rgb(17, 27, 20)");
    await theme.press("Enter");
    await expect(theme).toHaveAccessibleName(/Theme: System/);
    const hostRow = host.getByRole("listitem").filter({
      has: host.getByText("Ada", { exact: true }),
    });
    await expect(hostRow.getByText("Host", { exact: true })).toBeVisible();
    await expect(hostRow.getByText("You", { exact: true })).toBeVisible();
    await expect(hostRow.getByText("Connected", { exact: true })).toBeVisible();

    await host.reload();
    await expect(
      host.getByRole("heading", { name: "Participants (1/20)" }),
    ).toBeVisible();
    await expect(hostRow.getByText("Host", { exact: true })).toBeVisible();
    await expect(hostRow.getByText("You", { exact: true })).toBeVisible();
    await expect(
      host.getByRole("button", { name: "End room", exact: true }),
    ).toBeVisible();

    let admissions = 0;
    const reports: string[] = [];
    viewer.on("request", (request) => {
      if (request.url().endsWith("/api/client-errors"))
        reports.push(request.postDataJSON().operation);
      if (request.method() === "POST" && request.url().endsWith("/join"))
        admissions++;
    });
    let attempts = 0;
    let drop: (() => void) | undefined;
    await viewer.routeWebSocket("**/api/rooms/*/ws", (socket) => {
      attempts++;
      if (attempts === 2) {
        socket.close({ code: 1012, reason: "Test outage" });
        return;
      }
      const server = socket.connectToServer();
      drop = () => {
        socket.close({ code: 1012, reason: "Test outage" });
        server.close({ code: 1012, reason: "Test outage" });
      };
    });
    await viewer.goto(invitation);
    await admit(viewer, "ADA", "Join room");
    await expect(viewer.getByRole("alert")).toHaveText(
      "This display name is already in use.",
    );
    await expect(viewer.getByText(/Error code:/)).toHaveCount(0);
    expect(reports).not.toContain("join");
    const alertColor = await viewer.getByRole("alert").evaluate((element) => {
      const channels = getComputedStyle(element)
        .color.match(/\d+(\.\d+)?/g)
        ?.map(Number);
      if (!channels || channels.length < 3)
        throw new Error("Expected an RGB alert color.");
      return channels;
    });
    expect(alertColor[0]).toBeGreaterThan(alertColor[1] ?? 0);
    expect(alertColor[0]).toBeGreaterThan(alertColor[2] ?? 0);
    await admit(viewer, "Lin", "Join room");
    await expect(viewer).toHaveURL(invitation);
    await viewer.getByRole("tab", { name: "Participants" }).click();
    await expect(
      viewer.getByRole("heading", { name: "Participants (2/20)" }),
    ).toBeVisible();
    await expect(
      viewer.getByRole("heading", { name: "Waiting for the host’s video" }),
    ).toBeVisible();
    await expect(
      viewer.getByText("The host has not chosen a file to stream yet."),
    ).toBeVisible();
    await expect(host.getByText("Lin joined the room")).toBeVisible();
    await expectToastHue(host, "info", 180, 260);
    await expect(viewer.getByRole("listitem").first()).toContainText("Ada");
    await expect(viewer.getByRole("listitem").last()).toContainText("You");
    expect(admissions).toBe(2);
    if (!drop) throw new Error("Expected an established socket.");
    drop();
    await expect(
      viewer.getByText("Connection lost. Reconnecting…"),
    ).toBeVisible();
    await expect(
      viewer.getByRole("button", { name: "Leave room" }),
    ).toBeEnabled();
    expect(admissions).toBe(2);

    expect(reports).not.toContain("join");
    expect(reports).not.toContain("socket");
    let freshAdmissions = 0;
    fresh.on("request", (request) => {
      if (request.method() === "POST" && request.url().endsWith("/join"))
        freshAdmissions++;
    });
    await fresh.goto(invitation);
    await expect(
      fresh.getByRole("heading", { name: "Movie night" }),
    ).toBeVisible();
    const hostSession = await host.evaluate(() =>
      Object.fromEntries(
        Object.keys(sessionStorage).map((key) => [
          key,
          sessionStorage.getItem(key),
        ]),
      ),
    );
    const roomId = new URL(invitation).pathname.split("/").at(-1);
    await host.setViewportSize({ width: 390, height: 844 });
    await host.getByRole("button", { name: "Leave room" }).click();
    const leave = host.getByRole("dialog");
    await expect(leave).toBeVisible();
    await expect(leave.getByRole("button", { name: "Cancel" })).toBeFocused();
    const leaveSize = await leave.boundingBox();
    await host.keyboard.press("Escape");
    await expect(
      host.getByRole("button", { name: "Leave room" }),
    ).toBeFocused();
    await expect(host).toHaveURL(invitation);
    await host.getByRole("button", { name: "End room", exact: true }).click();
    const end = host.getByRole("dialog", { name: "End this room?" });
    await expect(end.getByRole("button", { name: "Cancel" })).toBeFocused();
    const endSize = await end.boundingBox();
    expect(endSize).toEqual(leaveSize);
    await host.keyboard.press("Escape");
    await host.getByRole("button", { name: "Leave room" }).click();
    await leave.getByRole("button", { name: "Leave room" }).click();
    await expect(host).toHaveURL(baseURL + "/");
    expect(await host.evaluate(() => Object.keys(sessionStorage))).toEqual([]);
    await expect(viewer.getByText("Lin is now the host")).toBeVisible();
    await expect(viewer.getByText("Ada left the room")).toBeVisible();

    await host.evaluate((snapshot) => {
      for (const [key, value] of Object.entries(snapshot))
        if (value !== null) sessionStorage.setItem(key, value);
    }, hostSession);
    await host.goto(invitation);
    await expect(
      host.getByRole("heading", { name: "Movie night" }),
    ).toBeVisible();
    await expect(host.getByRole("status")).toHaveText(
      "Your previous room session could not be restored. Join again to continue.",
    );
    expect(await host.evaluate(() => Object.keys(sessionStorage))).toEqual([]);

    await admit(fresh, "Ada", "Join room");
    await expect(
      fresh.getByRole("heading", { name: "Participants (2/20)" }),
    ).toBeVisible();
    expect(freshAdmissions).toBe(1);
    expect(
      await fresh.evaluate(() => [
        localStorage.length,
        Object.keys(sessionStorage),
        document.cookie,
      ]),
    ).toEqual([0, [`streamlocal.room.${roomId}`], ""]);
    const anotherTab = await freshContext.newPage();
    try {
      await anotherTab.goto(invitation);
      await expect(
        anotherTab.getByRole("heading", { name: "Movie night" }),
      ).toBeVisible();
      expect(await anotherTab.evaluate(() => sessionStorage.length)).toBe(0);
    } finally {
      await anotherTab.close();
    }
    await fresh.reload();
    await expect(
      fresh.getByRole("heading", { name: "Participants (2/20)" }),
    ).toBeVisible();
    await expect(fresh.getByRole("listitem").last()).toContainText("You");
    expect(freshAdmissions).toBe(1);
    expect(
      await fresh.evaluate(() => [
        localStorage.length,
        Object.keys(sessionStorage),
        document.cookie,
      ]),
    ).toEqual([0, [`streamlocal.room.${roomId}`], ""]);

    await viewer.getByRole("button", { name: "End room", exact: true }).click();
    await viewer
      .getByRole("dialog")
      .getByRole("button", { name: "End room for everyone" })
      .click();
    for (const page of [viewer, fresh]) {
      await expect(
        page.getByRole("heading", { name: "Room closed" }),
      ).toBeVisible();
      expect(await page.evaluate(() => Object.keys(sessionStorage))).toEqual(
        [],
      );
    }
    await host.goto(invitation);

    await expect(
      host.getByRole("heading", { name: "Room unavailable" }),
    ).toBeVisible();
    await expect(host.getByRole("button", { name: "Join room" })).toHaveCount(
      0,
    );
  } finally {
    await Promise.all(
      [hostContext, viewerContext, freshContext].map((context) =>
        context.close(),
      ),
    );
  }
});

test("shows the verified join failure and keeps unknown response text private", async ({
  page,
  baseURL,
}) => {
  await mockChallenge(page.context(), new URL(baseURL!).origin);
  const timeout =
    "The security check timed out during verification. Try again.";
  let message = timeout;
  await page.route("**/api/rooms/*/invitation", (route) =>
    route.fulfill({ json: { name: "Movie night" } }),
  );
  await page.route("**/api/rooms/*/join", (route) =>
    route.fulfill({ status: 503, json: { code: "UNAVAILABLE", message } }),
  );
  await page.goto("/room/9d6f7281-8ad3-4ecd-a2b5-8a01a73eab41");
  const delivery = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/client-errors") &&
      response.request().postDataJSON().operation === "join",
  );
  await admit(page, "Lin", "Join room");
  await expect(page.getByRole("alert")).toHaveText(timeout);
  const report = await delivery;
  expect(report.status()).toBe(204);
  const event = report.request().postDataJSON();
  expect(event.rawError.message).toBe(timeout);
  expect(event.roomId).toBe("9d6f7281-8ad3-4ecd-a2b5-8a01a73eab41");
  await expect(page.getByText("Error code: " + event.id)).toBeVisible();
  await page
    .locator(".join-card")
    .getByRole("button", { name: "Report a bug with error code" })
    .click();
  await expect(page.getByLabel("Error reference")).toHaveValue(event.id);
  await page.keyboard.press("Escape");
  message = "private provider detail";
  await admit(page, "Lin", "Join room");
  await expect(page.getByRole("alert")).not.toHaveText(timeout);
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.locator("body")).not.toContainText(message);
});
