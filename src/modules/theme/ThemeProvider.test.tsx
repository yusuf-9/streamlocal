// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { flushSync } from "react-dom";
import { afterEach, expect, test, vi } from "vitest";
import type { Theme } from "./theme";
import ThemeButton from "./ThemeButton";
import ThemeProvider from "./ThemeProvider";

afterEach(cleanup);

test("keeps selection in memory and reports inaccessible storage and document without exposing thrown values", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const blocked = () => {
    throw "private detail";
  };
  try {
    render(
      <ThemeProvider
        environment={{ read: blocked, write: blocked, apply: blocked }}
      >
        <ThemeButton />
      </ThemeProvider>,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Theme: System. Switch to light" }),
    );
    expect(
      screen.getByRole("button", { name: "Theme: Light. Switch to dark" }),
    ).toBeTruthy();
    expect(warn.mock.calls).toEqual([
      ["Saved theme unavailable. Using system theme."],
      ["Could not apply document theme."],
      ["Theme preference will apply to this page only."],
      ["Could not apply document theme."],
    ]);
  } finally {
    warn.mockRestore();
  }
});

function firstPaint(environment: {
  read(): string | null;
  write(theme: Theme): void;
  apply(theme: Theme): void;
}): string {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  flushSync(() => {
    root.render(
      <ThemeProvider environment={environment}>
        <ThemeButton />
      </ThemeProvider>,
    );
  });
  const label =
    container.querySelector("button")?.getAttribute("aria-label") ?? "";
  act(() => root.unmount());
  container.remove();
  return label;
}

test("paints the saved theme on the first render when storage is available", () => {
  expect(
    firstPaint({
      read: () => "dark",
      write: vi.fn(),
      apply: vi.fn(),
    }),
  ).toBe("Theme: Dark. Switch to system");
});

test("keeps the system theme on the first render when storage is blocked", () => {
  const blocked = () => {
    throw new Error("Storage unavailable");
  };
  expect(firstPaint({ read: blocked, write: blocked, apply: vi.fn() })).toBe(
    "Theme: System. Switch to light",
  );
});

test("applies the saved theme for the mounted document", () => {
  const apply = vi.fn();
  render(
    <ThemeProvider
      environment={{
        read: () => "dark",
        write: vi.fn(),
        apply,
      }}
    >
      <ThemeButton />
    </ThemeProvider>,
  );
  expect(
    screen.getByRole("button", { name: "Theme: Dark. Switch to system" }),
  ).toBeTruthy();
  expect(apply).toHaveBeenCalledWith("dark");
});

test("hydrates public markup without applying the server fallback over a saved theme", async () => {
  const container = document.createElement("div");
  container.innerHTML = renderToString(
    <ThemeProvider>
      <ThemeButton />
    </ThemeProvider>,
  );
  const environment = {
    read: vi.fn(() => "dark"),
    write: vi.fn(),
    apply: vi.fn(),
  };
  const onRecoverableError = vi.fn();
  let root!: ReturnType<typeof hydrateRoot>;
  await act(async () => {
    root = hydrateRoot(
      container,
      <ThemeProvider environment={environment}>
        <ThemeButton />
      </ThemeProvider>,
      { onRecoverableError },
    );
  });
  try {
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(environment.apply.mock.calls).toEqual([["dark"]]);
    const button = container.querySelector("button")!;
    expect(button.getAttribute("aria-label")).toBe(
      "Theme: Dark. Switch to system",
    );
    fireEvent.click(button);
    expect(environment.apply.mock.calls).toEqual([["dark"], ["system"]]);
    expect(environment.write).toHaveBeenCalledWith("system");
    expect(environment.read).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
  }
});
