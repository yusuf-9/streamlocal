import { expect, test } from "@playwright/test";

test("landing totals show real zeroes and disappear on failure", async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.route("**/*", (route) =>
    route
      .request()
      .url()
      .startsWith(baseURL + "/")
      ? route.continue()
      : route.abort(),
  );
  const path = "**/api/metrics";
  await page.route(path, (route) =>
    route.fulfill({
      json: { roomsCreated: 0, videosPlayed: 12, usersJoined: 1234 },
    }),
  );
  await page.goto("/");
  const stats = page.getByRole("region", { name: "Streamlocal totals" });
  await expect(stats).toBeVisible();
  await expect(stats.locator("dt")).toHaveText([
    "Rooms created",
    "Videos played",
    "Users joined",
  ]);
  await expect(stats.locator("dd")).toHaveText(["0", "12", "1,234"]);
  expect(await stats.evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(
    360,
  );
  await page.route(path, (route) => route.fulfill({ status: 503 }));
  const failure = page.waitForResponse(path);
  await page.reload();
  expect((await failure).status()).toBe(503);
  await expect(stats).toBeHidden();
  await expect(page.getByRole("button", { name: "New room" })).toBeVisible();
});

test("landing content stays fixed while totals load", async ({
  page,
  baseURL,
}) => {
  await page.route("**/*", (route) =>
    route
      .request()
      .url()
      .startsWith(baseURL + "/")
      ? route.continue()
      : route.abort(),
  );
  let requested!: () => void;
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    requested = resolve;
  });
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/metrics", async (route) => {
    requested();
    await hold;
    await route.fulfill({
      json: { roomsCreated: 43, videosPlayed: 19, usersJoined: 65 },
    });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await pending;
  await page.evaluate(() => document.fonts.ready);

  const targets = [
    page.locator(".landing-story"),
    page.locator(".landing-entry"),
    page.locator(".public-footer"),
  ];
  const before = await Promise.all(
    targets.map((target) => target.boundingBox()),
  );
  release();
  await expect(
    page.getByRole("region", { name: "Streamlocal totals" }),
  ).toBeVisible();
  const after = await Promise.all(
    targets.map((target) => target.boundingBox()),
  );
  for (const [index, box] of after.entries()) {
    expect(box).not.toBeNull();
    expect(before[index]).not.toBeNull();
    expect(Math.abs(box!.y - before[index]!.y)).toBeLessThan(1);
  }
});
