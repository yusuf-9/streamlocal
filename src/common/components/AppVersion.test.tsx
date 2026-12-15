// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import AppVersion from "./AppVersion";

afterEach(cleanup);

test("shows the compiled package version as a labelled corner label", () => {
  const { container } = render(<AppVersion />);

  expect(
    screen.getByLabelText(/^Streamlocal version \d+\.\d+\.\d+/),
  ).toBeTruthy();
  expect(container.textContent).toMatch(/^v\d+\.\d+\.\d+/);
});
