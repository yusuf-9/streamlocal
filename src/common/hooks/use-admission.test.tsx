// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { DependencyContext } from "@/app/contexts/dependency.context";
import AdmissionForm from "@/common/components/AdmissionForm";
import { AdmissionChallengeError } from "@/common/services/turnstile";
import type { AppDependencies } from "@/app/contexts/dependency.context";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function dependencies(
  challenge: AppDependencies["turnstile"]["challenge"],
): AppDependencies {
  return {
    roomsApi: {
      create: vi.fn(),
      join: vi.fn(),
      verifyMembership: vi.fn(),
    } as unknown as AppDependencies["roomsApi"],
    identity: {
      admitted: vi.fn(),
      read: vi.fn(),
      clear: vi.fn(),
    },
    turnstile: { challenge },
    browser: {
      origin: "https://app.invalid",
      clock: () => 0,
      randomId: () => "id",
      later: () => () => undefined,
      createSocket: () => {
        throw new Error("unused");
      },
      copyText: async () => undefined,
    },
  };
}

function renderForm(challenge: AppDependencies["turnstile"]["challenge"]) {
  render(
    <DependencyContext.Provider value={dependencies(challenge)}>
      <AdmissionForm siteKey="site-key" admitted={vi.fn()} />
    </DependencyContext.Provider>,
  );
  fireEvent.change(screen.getByPlaceholderText("Your name"), {
    target: { value: "Ada" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create room" }));
}

test("shows the challenge message when admission throws AdmissionChallengeError", async () => {
  renderForm(async () => {
    throw new AdmissionChallengeError("rejected");
  });
  expect(await screen.findByRole("alert")).toHaveProperty(
    "textContent",
    "The security check failed. Try again.",
  );
});

test("logs an Error instance and keeps the admission failure generic", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  renderForm(async () => {
    throw new Error("widget cleanup failed");
  });
  expect(await screen.findByRole("alert")).toHaveProperty(
    "textContent",
    "This service is temporarily unavailable.",
  );
  await waitFor(() =>
    expect(warn).toHaveBeenCalledWith("Admission failed.", "Error"),
  );
});

test("logs a non-Error throw without treating it as an Error instance", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  renderForm(async () => {
    throw "private detail";
  });
  expect(await screen.findByRole("alert")).toHaveProperty(
    "textContent",
    "This service is temporarily unavailable.",
  );
  await waitFor(() =>
    expect(error).toHaveBeenCalledWith(
      "Admission failed with an unexpected value.",
    ),
  );
});
