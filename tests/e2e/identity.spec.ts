import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { transformWithEsbuild } from "vite";

test("a browser fixture holds admission in one running instance and loses it on reload", async ({
  page,
  baseURL,
  browser,
}) => {
  const path = "/__test_identity";
  const ts = await readFile(
    new URL("../../src/common/services/identity.ts", import.meta.url),
    "utf8",
  );
  const identity = await transformWithEsbuild(ts, "identity.ts", {
    loader: "ts",
    format: "esm",
  });
  const installFixture = async (target: typeof page) => {
    await target.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== baseURL) return route.abort();
      if (url.pathname === path + "/store.js")
        return route.fulfill({
          contentType: "text/javascript",
          body: identity.code,
        });
      if (url.pathname !== path) return route.abort();
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html>
          <button>Admit fixture</button><output>Fresh instance</output>
          <script type="module">
          import { createRoomIdentity } from "${path}/store.js";
          const store = createRoomIdentity();
          document.querySelector("button").addEventListener("click", () => {
            store.admitted({ roomId: "fixture", participantId: "test", token: "local-only", createdAt: 0, expiresAt: 1, isHost: true });
            const admitted = store.read("fixture") !== null;
            document.querySelector("output").textContent = admitted ? "Identity present" : "Fresh instance";
          });
          </script>`,
      });
    });
  };
  await installFixture(page);
  await page.goto(path);
  await page.getByRole("button").click();
  await expect(page.getByRole("status")).toHaveText("Identity present");

  const viewer = await browser.newContext({ baseURL });
  try {
    const freshTab = await viewer.newPage();
    await installFixture(freshTab);
    await freshTab.goto(path);
    await expect(freshTab.getByRole("status")).toHaveText("Fresh instance");
  } finally {
    await viewer.close();
  }

  await page.reload();
  await expect(page.getByRole("status")).toHaveText("Fresh instance");
  expect(
    await page.evaluate(() => [localStorage.length, sessionStorage.length]),
  ).toEqual([0, 0]);
});
