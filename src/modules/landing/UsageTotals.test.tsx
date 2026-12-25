// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import {
  DependencyContext,
  type AppDependencies,
} from "@/app/contexts/dependency.context";
import type { Metrics } from "@/shared/contracts/metrics";
import type { ErrorCode, Result } from "@/shared/contracts/http";
import UsageTotals from "./UsageTotals";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type MetricsRequest = AppDependencies["roomsApi"]["metrics"];

function renderTotals(metrics: MetricsRequest) {
  const dependencies = {
    roomsApi: { metrics },
  } as unknown as AppDependencies;
  return render(
    <DependencyContext.Provider value={dependencies}>
      <UsageTotals />
    </DependencyContext.Provider>,
  );
}

const totals: Metrics = {
  roomsCreated: 0,
  videosPlayed: 12,
  usersJoined: 1234,
};

test("formats loaded totals and resets when the API dependency changes", async () => {
  const first = vi.fn<MetricsRequest>(async () => [totals, null]);
  let resolveSecond!: (result: Result<Metrics, ErrorCode>) => void;
  const second = vi.fn<MetricsRequest>(
    () =>
      new Promise((resolve) => {
        resolveSecond = resolve;
      }),
  );
  const { rerender } = renderTotals(first);
  const region = await screen.findByRole("region", {
    name: "Streamlocal totals",
  });
  expect(
    [...region.querySelectorAll("dt")].map((node) => node.textContent),
  ).toEqual(["Rooms created", "Videos played", "Users joined"]);
  expect(
    [...region.querySelectorAll("dd")].map((node) => node.textContent),
  ).toEqual(["0", "12", "1,234"]);

  const firstSignal = first.mock.calls[0]?.[0];
  rerender(
    <DependencyContext.Provider
      value={{ roomsApi: { metrics: second } } as unknown as AppDependencies}
    >
      <UsageTotals />
    </DependencyContext.Provider>,
  );
  expect(firstSignal?.aborted).toBe(true);
  expect(
    screen.queryByRole("region", { name: "Streamlocal totals" }),
  ).toBeNull();
  await waitFor(() => expect(second).toHaveBeenCalledTimes(1));
  await act(async () => {
    resolveSecond([{ ...totals, videosPlayed: 99 }, null]);
  });
  expect(await screen.findByText("99")).toBeTruthy();
});

test("aborts a slow totals request after five seconds without showing data", async () => {
  vi.useFakeTimers();
  let aborted = false;
  const metrics = vi.fn<MetricsRequest>(
    (signal) =>
      new Promise((resolve) => {
        signal.addEventListener("abort", () => {
          aborted = true;
          resolve([null, "UNAVAILABLE"]);
        });
      }),
  );
  renderTotals(metrics);
  await act(async () => {
    await Promise.resolve();
  });
  expect(metrics).toHaveBeenCalledTimes(1);
  expect(aborted).toBe(false);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
  expect(aborted).toBe(true);
  expect(
    screen.queryByRole("region", { name: "Streamlocal totals" }),
  ).toBeNull();
});

test("hides totals and logs only the failure name when a read rejects", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const metrics = vi.fn<MetricsRequest>(async () => {
    throw new Error("private response detail");
  });
  renderTotals(metrics);
  await waitFor(() =>
    expect(warn).toHaveBeenCalledWith(
      "Usage totals could not be loaded.",
      "Error",
    ),
  );
  expect(warn.mock.calls.flat().join(" ")).not.toContain("private");
  expect(
    screen.queryByRole("region", { name: "Streamlocal totals" }),
  ).toBeNull();
});
