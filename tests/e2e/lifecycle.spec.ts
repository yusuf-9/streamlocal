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
  await page.getByRole("textbox", { name: "Display name" }).fill(name);
  await page.getByRole("button", { name: action }).click();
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
    await host.getByRole("button", { name: "Copy invitation" }).click();
    await expect(host.getByText("Invitation copied")).toBeVisible();
    const invitation = await host.evaluate(() =>
      navigator.clipboard.readText(),
    );
    expect(invitation).toBe(host.url());
    expect(new URL(invitation).search).toBe("");
    await host.getByText("Room information").click();
    await expect(host.getByText("Expires", { exact: true })).toBeVisible();

    let admissions = 0;
    viewer.on("request", (request) => {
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
    await admit(viewer, "Lin", "Join room");
    await expect(viewer).toHaveURL(invitation);
    await viewer.getByRole("tab", { name: "Participants" }).click();
    await expect(
      viewer.getByRole("heading", { name: "Participants (2/20)" }),
    ).toBeVisible();
    await expect(host.getByText("Lin joined the room")).toBeVisible();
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

    await fresh.goto(invitation);
    await expect(
      fresh.getByRole("heading", { name: "Join a watch room" }),
    ).toBeVisible();
    await host.getByRole("button", { name: "Leave room" }).click();
    const leave = host.getByRole("dialog");
    await expect(leave).toBeVisible();
    await expect(leave.getByRole("button", { name: "Cancel" })).toBeFocused();
    await host.keyboard.press("Escape");
    await expect(
      host.getByRole("button", { name: "Leave room" }),
    ).toBeFocused();
    await expect(host).toHaveURL(invitation);
    await host.getByRole("button", { name: "Leave room" }).click();
    await leave.getByRole("button", { name: "Leave room" }).click();
    await expect(host).toHaveURL(baseURL + "/");
    await expect(viewer.getByText("Lin is now the host")).toBeVisible();
    await expect(viewer.getByText("Ada left the room")).toBeVisible();

    await admit(fresh, "Ada", "Join room");
    await expect(
      fresh.getByRole("heading", { name: "Participants (2/20)" }),
    ).toBeVisible();
    await fresh.reload();
    expect(
      await fresh.evaluate(() => [
        localStorage.length,
        sessionStorage.length,
        document.cookie,
      ]),
    ).toEqual([0, 0, ""]);
    await expect(
      fresh.getByRole("heading", { name: "Join a watch room" }),
    ).toBeVisible();
    await admit(fresh, "Ada", "Join room");
    await expect(fresh.getByRole("alert")).toHaveText(
      "This display name is already in use.",
    );
    await admit(fresh, "Ada again", "Join room");
    await expect(
      fresh.getByRole("heading", { name: "Participants (3/20)" }),
    ).toBeVisible();

    await viewer.getByRole("button", { name: "End room", exact: true }).click();
    await viewer
      .getByRole("dialog")
      .getByRole("button", { name: "End room for everyone" })
      .click();
    for (const page of [viewer, fresh])
      await expect(
        page.getByRole("heading", { name: "Room closed" }),
      ).toBeVisible();
    await host.goto(invitation);
    await admit(host, "After", "Join room");
    await expect(
      host.getByRole("heading", { name: "Room unavailable" }),
    ).toBeVisible();
  } finally {
    await Promise.all(
      [hostContext, viewerContext, freshContext].map((context) =>
        context.close(),
      ),
    );
  }
});
