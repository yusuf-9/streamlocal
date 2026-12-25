import { afterEach, expect, test, vi } from "vitest";
import * as reporting from "@/common/services/error-reporting";
import { FAILURE_MESSAGES } from "@/shared/contracts/http";
import {
  commandFailureMessage,
  localFailure,
  socketFailure,
} from "./socket-failure";

afterEach(() => {
  vi.restoreAllMocks();
});

test.each(["leave", "terminate", "playback"] as const)(
  "reports terminal %s failures with a matching reference",
  (operation) => {
    const report = vi
      .spyOn(reporting, "reportError")
      .mockReturnValue("reference");
    const message = FAILURE_MESSAGES[operation];
    expect(commandFailureMessage(socketFailure("UNAVAILABLE"), operation)).toBe(
      message + " Error code: reference",
    );
    expect(report).toHaveBeenCalledExactlyOnceWith("socket", {
      code: "UNAVAILABLE",
      message,
    });
  },
);

test("local timeouts report once while contention and disconnects remain local", () => {
  const report = vi
    .spyOn(reporting, "reportError")
    .mockReturnValue("reference");
  for (const reason of ["busy", "duplicate", "disconnected"] as const)
    expect(commandFailureMessage(localFailure(reason), "leave")).not.toContain(
      "Error code:",
    );
  expect(
    commandFailureMessage(socketFailure("FORBIDDEN"), "terminate"),
  ).not.toContain("Error code:");
  expect(commandFailureMessage(localFailure("timeout"), "playback")).toContain(
    "Error code: reference",
  );
  expect(report).toHaveBeenCalledExactlyOnceWith("socket", {
    code: "UNAVAILABLE",
    name: "TimeoutError",
    message: FAILURE_MESSAGES.playback,
  });
});
