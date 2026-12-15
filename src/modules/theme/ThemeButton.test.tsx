// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import ThemeProvider from "./ThemeProvider";
import ThemeButton from "./ThemeButton";

afterEach(cleanup);

test("allows an accessible theme change when storage access is blocked", () => {
  const apply = vi.fn();
  const blocked = () => {
    throw new Error("Storage unavailable");
  };
  render(
    <ThemeProvider environment={{ read: blocked, write: blocked, apply }}>
      <ThemeButton />
    </ThemeProvider>,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Theme: System. Switch to light" }),
  );
  expect(apply).toHaveBeenCalledWith("light");
  fireEvent.click(
    screen.getByRole("button", { name: "Theme: Light. Switch to dark" }),
  );
  expect(
    screen.getByRole("button", { name: "Theme: Dark. Switch to system" }),
  ).toBeTruthy();
  expect(apply).toHaveBeenCalledWith("dark");
});
