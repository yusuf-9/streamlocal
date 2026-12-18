// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, test } from "vitest";
import ThemeProvider from "@/modules/theme/ThemeProvider";
import PublicLayout from "./PublicLayout";

afterEach(cleanup);

test("links the public header to the repository and credits the author", () => {
  render(
    <ThemeProvider>
      <MemoryRouter>
        <PublicLayout />
      </MemoryRouter>
    </ThemeProvider>,
  );
  const navigation = screen.getByRole("navigation", {
    name: "Main navigation",
  });
  expect(navigation.querySelector('a[href="/about"]')).toBeNull();
  expect(
    screen.getByRole("link", { name: "Streamlocal on GitHub" }),
  ).toHaveProperty("href", "https://github.com/yusuf-9/streamlocal");
  expect(screen.getByRole("link", { name: "@Yusuf" })).toHaveProperty(
    "href",
    "https://github.com/yusuf-9",
  );
  expect(screen.getByRole("link", { name: "About" })).toBeTruthy();
});
