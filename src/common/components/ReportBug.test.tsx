// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import {
  DependencyContext,
  type AppDependencies,
} from "@/app/contexts/dependency.context";
import ReportBug from "./ReportBug";

const errorId = "183cac1d-78fe-4d42-9871-0ddb2332812c";

beforeAll(() => {
  if (!HTMLDialogElement.prototype.showModal)
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.setAttribute("open", "");
    };
  if (!HTMLDialogElement.prototype.close)
    HTMLDialogElement.prototype.close = function close() {
      this.removeAttribute("open");
    };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

afterAll(() => {
  vi.unstubAllGlobals();
});

function fixture(
  submitBugReport = vi.fn<AppDependencies["submitBugReport"]>(
    async () => "saved",
  ),
) {
  const copyText = vi.fn(async () => undefined);
  const randomId = vi.fn(() => `report-${randomId.mock.calls.length}`);
  const dependencies: AppDependencies = {
    submitBugReport,
    roomsApi: {} as AppDependencies["roomsApi"],
    identity: {} as AppDependencies["identity"],
    turnstile: { challenge: vi.fn() },
    browser: {
      origin: "https://app.invalid",
      clock: () => 0,
      randomId,
      later: () => () => undefined,
      createSocket: () => {
        throw new Error("unused");
      },
      copyText,
    },
  };
  return { submitBugReport, copyText, randomId, dependencies };
}

function renderTrigger(
  dependencies: AppDependencies,
  props: { errorId?: string; label?: string } = {},
) {
  render(
    <DependencyContext.Provider value={dependencies}>
      <ReportBug {...props} />
    </DependencyContext.Provider>,
  );
}

test("focuses the description, reuses a failed submission for unchanged retries, and copies the saved reference", async () => {
  const submit = vi
    .fn<AppDependencies["submitBugReport"]>()
    .mockResolvedValueOnce("unconfirmed")
    .mockResolvedValueOnce("saved");
  const { dependencies, copyText } = fixture(submit);
  renderTrigger(dependencies, {
    errorId,
    label: "Report a bug with error code",
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Report a bug with error code" }),
  );
  const description = screen.getByLabelText("What went wrong?");
  expect(document.activeElement).toBe(description);
  expect(screen.getByLabelText("Error reference (optional)")).toHaveProperty(
    "value",
    errorId,
  );
  fireEvent.change(description, { target: { value: "Movie froze" } });
  fireEvent.click(screen.getByRole("button", { name: "Submit report" }));
  expect(await screen.findByRole("alert")).toHaveProperty(
    "textContent",
    "We couldn’t confirm your report was saved. Please try again.",
  );
  expect(description).toHaveProperty("value", "Movie froze");
  fireEvent.click(screen.getByRole("button", { name: "Submit report" }));
  expect(await screen.findByRole("status")).toHaveProperty(
    "textContent",
    "Thanks, your report was saved. Keep this reference for follow-up.",
  );
  const first = submit.mock.calls[0][0];
  const second = submit.mock.calls[1][0];
  expect(second.id).toBe(first.id);
  expect(screen.getByText(first.id)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Copy reference" }));
  await waitFor(() => expect(copyText).toHaveBeenCalledWith(first.id));
  expect(
    await screen.findByText("Reference copied to the clipboard."),
  ).toBeTruthy();
});

test("uses a fresh submission id after editing a failed draft", async () => {
  const submit = vi
    .fn<AppDependencies["submitBugReport"]>()
    .mockResolvedValueOnce("unconfirmed")
    .mockResolvedValueOnce("saved");
  const { dependencies } = fixture(submit);
  renderTrigger(dependencies);
  fireEvent.click(screen.getByRole("button", { name: "Report a bug" }));
  const description = screen.getByLabelText("What went wrong?");
  fireEvent.change(description, { target: { value: "Movie froze" } });
  fireEvent.click(screen.getByRole("button", { name: "Submit report" }));
  await screen.findByRole("alert");
  fireEvent.change(description, { target: { value: "Movie froze on seek" } });
  fireEvent.click(screen.getByRole("button", { name: "Submit report" }));
  await screen.findByRole("status");
  const first = submit.mock.calls[0][0];
  const second = submit.mock.calls[1][0];
  expect(second.id).not.toBe(first.id);
  expect(second.description).toBe("Movie froze on seek");
});

test("keeps an overlong description in the dialog without submitting it", async () => {
  const { dependencies, submitBugReport } = fixture();
  renderTrigger(dependencies);
  fireEvent.click(screen.getByRole("button", { name: "Report a bug" }));
  const description = screen.getByLabelText("What went wrong?");
  fireEvent.change(description, { target: { value: "😀".repeat(2001) } });
  fireEvent.click(screen.getByRole("button", { name: "Submit report" }));
  expect(screen.getByRole("alert")).toHaveProperty(
    "textContent",
    "Keep the description within 2,000 characters.",
  );
  expect(submitBugReport).not.toHaveBeenCalled();
  expect(description).toHaveProperty("value", "😀".repeat(2001));
});

test("keeps the dialog open on Escape and prevents cancellation while pending", async () => {
  let resolve!: (outcome: "saved" | "unconfirmed") => void;
  const submit = vi.fn<AppDependencies["submitBugReport"]>(
    () =>
      new Promise((settle) => {
        resolve = settle;
      }),
  );
  const { dependencies } = fixture(submit);
  renderTrigger(dependencies);
  fireEvent.click(screen.getByRole("button", { name: "Report a bug" }));
  fireEvent.change(screen.getByLabelText("What went wrong?"), {
    target: { value: "Audio cut out" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Submit report" }));
  expect(screen.getByRole("button", { name: "Cancel" })).toHaveProperty(
    "disabled",
    true,
  );
  fireEvent(
    screen.getByRole("dialog"),
    new Event("cancel", { bubbles: true, cancelable: true }),
  );
  expect(screen.getByRole("dialog")).toBeTruthy();
  resolve("saved");
  expect(await screen.findByRole("status")).toBeTruthy();
});
