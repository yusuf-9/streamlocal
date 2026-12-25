// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import * as reporting from "@/common/services/error-reporting";
import { DependencyContext } from "@/app/contexts/dependency.context";
import AdmissionForm from "@/common/components/AdmissionForm";
import { AdmissionChallengeError } from "@/common/services/turnstile";
import type { AppDependencies } from "@/app/contexts/dependency.context";
import type { AdmissionResponse } from "@/shared/contracts/http";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const admission: AdmissionResponse = {
  roomId: "9d6f7281-8ad3-4ecd-a2b5-8a01a73eab41",
  participantId: "183cac1d-78fe-4d42-9871-0ddb2332812c",
  token: "fixture.payload.signature",
  createdAt: 0,
  expiresAt: 10_000,
  isHost: true,
};

function dependencies(
  challenge: AppDependencies["turnstile"]["challenge"],
  roomsApi: Partial<AppDependencies["roomsApi"]> = {},
): AppDependencies {
  return {
    submitBugReport: async () => "saved",
    roomsApi: {
      create: vi.fn(async () => [admission, null]),
      join: vi.fn(async () => [{ ...admission, isHost: false }, null]),
      verifyMembership: vi.fn(),
      ...roomsApi,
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

function renderForm(
  challenge: AppDependencies["turnstile"]["challenge"],
  options: {
    roomsApi?: Partial<AppDependencies["roomsApi"]>;
    admitted?: (value: AdmissionResponse) => void;
    roomId?: string;
    siteKey?: string | null;
    unavailable?: () => void;
    displayName?: string;
  } = {},
) {
  const admitted = options.admitted ?? vi.fn();
  const deps = dependencies(challenge, options.roomsApi);
  const view = render(
    <DependencyContext.Provider value={deps}>
      <AdmissionForm
        siteKey={options.siteKey === undefined ? "site-key" : options.siteKey}
        roomId={options.roomId}
        admitted={admitted}
        unavailable={options.unavailable}
      />
    </DependencyContext.Provider>,
  );
  if (!options.roomId)
    fireEvent.change(screen.getByLabelText("Room name"), {
      target: { value: "Movie night" },
    });
  fireEvent.change(screen.getByPlaceholderText("Your name"), {
    target: { value: options.displayName ?? "Ada" },
  });
  fireEvent.click(
    screen.getByRole("button", {
      name: options.roomId ? "Join room" : "Create room",
    }),
  );
  return { admitted, deps, view };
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

test("logs an Error instance and identifies the challenge stage", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  renderForm(async () => {
    throw new Error("widget cleanup failed");
  });
  expect(await screen.findByRole("alert")).toHaveProperty(
    "textContent",
    "The browser could not complete the security check. Try again.",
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
    "The browser could not complete the security check. Try again.",
  );
  await waitFor(() =>
    expect(error).toHaveBeenCalledWith(
      "Admission failed with an unexpected value.",
    ),
  );
});

test("shows an inline error for an invalid display name", async () => {
  renderForm(async () => "challenge-token", { displayName: "   " });
  expect(await screen.findByRole("alert")).toHaveProperty(
    "textContent",
    "Enter a display name with 1 to 30 characters.",
  );
});

test("creates a room and reports the admission to the form owner", async () => {
  const { admitted } = renderForm(async () => "challenge-token");
  await waitFor(() => expect(admitted).toHaveBeenCalledWith(admission));
});

test.each([
  Object.assign(new Error(), { name: "private detail" }),
  "private detail",
])(
  "shows a safe inline error when the admission callback throws (%#)",
  async (failure) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    renderForm(async () => "challenge-token", {
      admitted: () => {
        throw failure;
      },
    });
    expect((await screen.findByRole("alert")).textContent).toBe(
      "The browser could not finish opening the room.",
    );
    expect(screen.getByRole("button", { name: "Create room" })).toHaveProperty(
      "disabled",
      false,
    );
    if (failure instanceof Error)
      expect(warn).toHaveBeenCalledWith("Admission failed.", "Error");
    else
      expect(error).toHaveBeenCalledWith(
        "Admission failed with an unexpected value.",
      );
  },
);

test("shows the unavailable join state when the room cannot be entered", async () => {
  const unavailable = vi.fn();
  renderForm(async () => "challenge-token", {
    roomId: admission.roomId,
    unavailable,
    roomsApi: {
      join: vi.fn(async (): Promise<[null, "ROOM_UNAVAILABLE"]> => [
        null,
        "ROOM_UNAVAILABLE",
      ]),
    },
  });
  await waitFor(() => expect(unavailable).toHaveBeenCalled());
});

test("replacing the admission dependencies releases the form for another attempt", async () => {
  const { view, admitted } = renderForm(() => new Promise(() => {}));
  const next = dependencies(async () => "challenge-token");
  view.rerender(
    <DependencyContext.Provider value={next}>
      <AdmissionForm siteKey="site-key" admitted={admitted} />
    </DependencyContext.Provider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Create room" }));
  await waitFor(() => expect(admitted).toHaveBeenCalledWith(admission));
});

test("aborts an in-flight admission when the form unmounts", async () => {
  let settle: (token: string) => void = () => {};
  const challenge = vi.fn(
    (_container: HTMLElement, _siteKey: string, signal: AbortSignal) =>
      new Promise<string>((resolve, reject) => {
        settle = resolve;
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
      }),
  );
  const { view, admitted } = renderForm(challenge);
  await waitFor(() => expect(challenge).toHaveBeenCalled());
  const signal = challenge.mock.calls[0]?.[2];
  view.unmount();
  expect(signal?.aborted).toBe(true);
  settle("challenge-token");
  await Promise.resolve();
  expect(admitted).not.toHaveBeenCalled();
});

test("announces an admission reference and exposes a distinct report trigger", async () => {
  const report = vi
    .spyOn(reporting, "reportError")
    .mockReturnValue("admission-reference");
  try {
    renderForm(async () => "challenge-token", {
      roomId: admission.roomId,
      roomsApi: {
        join: vi.fn(async () => {
          throw new TypeError("offline");
        }),
      },
    });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(
      "The room could not confirm your entry. Try again.",
    );
    expect(screen.getByRole("status").textContent).toBe(
      "Error code: admission-reference",
    );
    expect(
      screen.getByRole("button", { name: "Report a bug with error code" }),
    ).toBeTruthy();
    expect(
      screen.getByPlaceholderText("Your name").getAttribute("aria-describedby"),
    ).toContain(screen.getByRole("status").id);
  } finally {
    report.mockRestore();
  }
});

test("a missing widget key explains the configuration failure before a challenge", async () => {
  const challenge = vi.fn(async () => "token");
  renderForm(challenge, { siteKey: null });
  expect(await screen.findByRole("alert")).toHaveProperty(
    "textContent",
    "The security check is not configured for this site.",
  );
  expect(challenge).not.toHaveBeenCalled();
});
