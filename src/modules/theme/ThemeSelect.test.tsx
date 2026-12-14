// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import ThemeProvider from "./ThemeProvider";
import ThemeSelect from "./ThemeSelect";

afterEach(cleanup);

test("allows an accessible theme change when storage access is blocked", () => {
  const apply = vi.fn();
  const blocked = () => {
    throw new Error("Storage unavailable");
  };
  render(
    <ThemeProvider environment={{ read: blocked, write: blocked, apply }}>
      <ThemeSelect />
    </ThemeProvider>,
  );
  const input = screen.getByLabelText("Theme") as HTMLSelectElement;
  expect(input.value).toBe("system");
  fireEvent.change(input, { target: { value: "dark" } });
  expect(input.value).toBe("dark");
  expect(apply).toHaveBeenCalledWith("dark");
});
