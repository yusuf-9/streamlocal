import { test, expect } from "@playwright/test";

test("retains the public report and ID on failure, then confirms storage", async ({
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
  const submissions: string[] = [];
  await page.route("**/api/bug-reports", (route) => {
    const data = route.request().postDataJSON();
    submissions.push(data.id);
    expect(data).not.toHaveProperty("roomId");
    return submissions.length === 1 ? route.abort() : route.continue();
  });
  await page.goto("/");
  const open = page.getByRole("button", { name: "Report a bug" });
  await open.click();
  const dialog = page.getByRole("dialog", { name: "Report a bug" });
  const description = dialog.getByLabel("What went wrong?");
  await expect(description).toBeFocused();
  const submit = dialog.getByRole("button", { name: "Submit report" });
  await description.fill("Authorization: Bearer example");
  await submit.click();
  await expect(dialog.getByRole("alert")).toContainText("credentials");
  expect(submissions).toHaveLength(0);
  await description.fill("Movie froze");
  await submit.click();
  await expect(dialog.getByRole("alert")).toContainText("try again");
  await expect(description).toHaveValue("Movie froze");
  await submit.click();
  await expect(dialog.getByRole("status")).toContainText("saved");
  expect(submissions).toHaveLength(2);
  expect(submissions[0]).toEqual(submissions[1]);
  await expect(dialog.locator("code")).toHaveText(submissions[0]);
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(open).toBeFocused();
});

test("reports include room context on admission and after joining", async ({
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
  await page.addInitScript(() => {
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
  await page.goto("/");
  await page.getByLabel("Room name").fill("Movie night");
  await page.getByLabel("Display name").fill("Sam");
  await page.getByRole("button", { name: "Create room" }).click();
  await expect(page.getByRole("button", { name: "Leave room" })).toBeVisible();
  const roomId = new URL(page.url()).pathname.split("/").at(-1);
  const open = page.getByRole("button", { name: "Report a bug" });
  await open.click();
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();
  await open.click();
  await page.getByLabel("What went wrong?").fill("Playback stalls");
  const errorId = crypto.randomUUID();
  await page.getByLabel("Error reference").fill(errorId);
  const request = page.waitForRequest("**/api/bug-reports");
  await page.getByRole("button", { name: "Submit report" }).click();
  expect((await request).postDataJSON()).toMatchObject({ roomId, errorId });
  await expect(page.getByRole("dialog").getByRole("status")).toContainText(
    "saved",
  );
  await page.getByRole("button", { name: "Done" }).click();
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await expect(page.getByRole("button", { name: "Join room" })).toBeVisible();
  await open.click();
  await expect(page.getByLabel("Error reference")).toHaveValue("");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(open).toBeFocused();
});
