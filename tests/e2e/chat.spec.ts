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

/** Reads a routed frame as text without assuming a Node or browser body type. */
function frameText(frame: string | Buffer): string {
  return typeof frame === "string" ? frame : frame.toString("utf8");
}

test("delivers pending and failed states, retries with the same identity and renders links safely", async ({
  browser,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Expected a loopback origin.");
  const hostContext = await browser.newContext({
    baseURL,
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const viewerContext = await browser.newContext({ baseURL });
  try {
    await Promise.all(
      [hostContext, viewerContext].map((context) =>
        mockChallenge(context, baseURL),
      ),
    );
    const host = await hostContext.newPage();
    const viewer = await viewerContext.newPage();

    let rejectNextChat = true;
    await host.routeWebSocket("**/api/rooms/*/ws", (socket) => {
      const server = socket.connectToServer();
      socket.onMessage((message) => {
        const text = frameText(message);
        const parsed = JSON.parse(text) as {
          type?: string;
          requestId?: string;
        };
        if (parsed.type === "chat.send" && rejectNextChat) {
          rejectNextChat = false;
          setTimeout(
            () =>
              socket.send(
                JSON.stringify({
                  type: "error",
                  requestId: parsed.requestId,
                  payload: {
                    code: "UNAVAILABLE",
                    message: "This service is temporarily unavailable.",
                  },
                }),
              ),
            50,
          );
          return;
        }
        server.send(text);
      });
      server.onMessage((message) => {
        const text = frameText(message);
        const parsed = JSON.parse(text) as { type?: string };
        if (parsed.type === "chat.sent")
          setTimeout(() => socket.send(text), 800);
        else socket.send(text);
      });
    });

    await host.goto("/");
    await admit(host, "Ada", "Create room");
    await expect(
      host.getByRole("heading", { name: "Participants (1/20)" }),
    ).toBeVisible();
    await host.getByRole("button", { name: "Copy invitation" }).click();
    const invitation = await host.evaluate(() =>
      navigator.clipboard.readText(),
    );
    await viewer.goto(invitation);
    await admit(viewer, "Lin", "Join room");
    await expect(
      viewer.getByRole("heading", { name: "Participants (2/20)" }),
    ).toBeVisible();

    const composer = host.getByLabel("Message");
    await composer.fill("Retry me");
    await composer.press("Enter");
    const failed = host.locator(".chat-message-failed");
    await expect(failed).toContainText("Retry me");
    await expect(failed).toContainText("Not sent.");
    await expect(viewer.locator(".chat-message")).toHaveCount(0);

    await failed.getByRole("button", { name: "Retry" }).click();
    const pending = host.locator(".chat-message-pending", {
      hasText: "Retry me",
    });
    await expect(pending).toBeVisible();
    await expect(
      viewer.locator(".chat-message", { hasText: "Retry me" }),
    ).toHaveCount(1);
    await expect(
      host.locator(".chat-message", { hasText: "Retry me" }),
    ).toHaveCount(1);
    await expect(pending).toHaveCount(0, { timeout: 5_000 });
    await expect(
      host.locator(".chat-message-sent", { hasText: "Retry me" }),
    ).toHaveCount(1);

    await composer.fill(
      "Hello 🌍\nWatch https://example.com/watch and javascript:alert(1)",
    );
    await composer.press("Enter");
    const safe = viewer.locator(".chat-message", { hasText: "Hello 🌍" });
    await expect(safe).toHaveCount(1);
    const link = safe.getByRole("link", {
      name: "https://example.com/watch",
    });
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noopener noreferrer nofollow");
    await expect(safe.getByText("javascript:alert(1)")).toBeVisible();
    await expect(safe.getByRole("link")).toHaveCount(1);
    await expect(
      host.locator(".chat-message", { hasText: "Hello 🌍" }),
    ).toHaveCount(1);
  } finally {
    await Promise.all([hostContext.close(), viewerContext.close()]);
  }
});

test("viewers recover the room-lifetime history in order after a connection drop", async ({
  browser,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Expected a loopback origin.");
  const hostContext = await browser.newContext({
    baseURL,
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const viewerContext = await browser.newContext({ baseURL });
  try {
    await Promise.all(
      [hostContext, viewerContext].map((context) =>
        mockChallenge(context, baseURL),
      ),
    );
    const host = await hostContext.newPage();
    const viewer = await viewerContext.newPage();

    let attempts = 0;
    let drop: (() => void) | undefined;
    await viewer.routeWebSocket("**/api/rooms/*/ws", (socket) => {
      attempts++;
      const server = socket.connectToServer();
      if (attempts === 1)
        drop = () => {
          socket.close({ code: 1012, reason: "Test outage" });
          server.close({ code: 1012, reason: "Test outage" });
        };
    });

    await host.goto("/");
    await admit(host, "Ada", "Create room");
    await host.getByRole("button", { name: "Copy invitation" }).click();
    const invitation = await host.evaluate(() =>
      navigator.clipboard.readText(),
    );
    await viewer.goto(invitation);
    await admit(viewer, "Lin", "Join room");
    await expect(
      viewer.getByRole("heading", { name: "Participants (2/20)" }),
    ).toBeVisible();

    const hostComposer = host.getByLabel("Message");
    const viewerComposer = viewer.getByLabel("Message");
    await hostComposer.fill("First");
    await hostComposer.press("Enter");
    await expect(
      viewer.locator(".chat-message", { hasText: "First" }),
    ).toHaveCount(1);
    await viewerComposer.fill("Second");
    await viewerComposer.press("Enter");
    await expect(
      host.locator(".chat-message", { hasText: "Second" }),
    ).toHaveCount(1);

    if (!drop) throw new Error("Expected an established viewer socket.");
    drop();
    await expect(
      viewer.getByText("Connection lost. Reconnecting…"),
    ).toBeVisible();
    await hostComposer.fill("Written while away");
    await hostComposer.press("Enter");
    await expect(viewer.getByText("Connection lost. Reconnecting…")).toBeHidden(
      { timeout: 10_000 },
    );

    const bodies = viewer.locator(".chat-body");
    await expect(bodies).toHaveCount(3);
    await expect(bodies.nth(0)).toHaveText("First");
    await expect(bodies.nth(1)).toHaveText("Second");
    await expect(bodies.nth(2)).toHaveText("Written while away");
    await expect(
      viewer.getByText("Lin", { exact: true }).first(),
    ).toBeVisible();

    await viewerComposer.fill("After reconnect");
    await viewerComposer.press("Enter");
    await expect(
      host.locator(".chat-message", { hasText: "After reconnect" }),
    ).toHaveCount(1);
    await expect(bodies).toHaveCount(4);
    expect(attempts).toBeGreaterThanOrEqual(2);
  } finally {
    await Promise.all([hostContext.close(), viewerContext.close()]);
  }
});
