// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { toast } from "sonner";
import { afterEach, expect, test } from "vitest";
import type { PublicSettings } from "@/shared/config/settings";
import App from "./index";
import "@/style.css";

const settings: PublicSettings = {
  turnstileSiteKey: null,
  maxParticipants: 20,
  roomTtlSeconds: 86_400,
  reconnectGraceSeconds: 120,
  chatMaxLength: 2_000,
  requestTimeoutMs: 15_000,
  maxUploadBytes: 2_000_000_000,
  initialBufferSeconds: 60,
  segmentDurationSeconds: 6,
  uploadConcurrency: 4,
  uploadMaxRetries: 3,
  playbackReportIntervalSeconds: 5,
  maxVoiceRecoveryAttempts: 3,
  voiceRecoveryIntervalMs: 2_000,
  activitySampleIntervalMs: 100,
  activityHoldDurationMs: 300,
  activityRmsThreshold: 0.02,
};

afterEach(() => {
  toast.dismiss();
  cleanup();
});

function renderApp() {
  return render(
    <MemoryRouter initialEntries={["/about"]}>
      <App settings={settings} />
    </MemoryRouter>,
  );
}

function toastByText(text: string): HTMLElement {
  const node = screen.getByText(text).closest("[data-sonner-toast]");
  if (!(node instanceof HTMLElement))
    throw new Error(`Expected a toast for ${text}.`);
  return node;
}

function backgroundHue(element: HTMLElement): number {
  const color = getComputedStyle(element).backgroundColor;
  const channels = color.match(/\d+(\.\d+)?/g)?.map(Number);
  if (!channels || channels.length < 3)
    throw new Error(`Expected an RGB background, received ${color}.`);
  const [red, green, blue] = channels.map((channel) => channel / 255);
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const delta = max - min;
  if (delta === 0) return 0;
  if (max === red)
    return ((green - blue) / delta) * 60 + (green < blue ? 360 : 0);
  if (max === green) return ((blue - red) / delta) * 60 + 120;
  return ((red - green) / delta) * 60 + 240;
}

test("paints error, warning, success and info toasts with distinct type colors", async () => {
  renderApp();
  toast.error("Upload failed");
  toast.warning("Upload is taking longer than expected");
  toast.success("Invitation copied");
  toast.info("Lin joined the room");

  await waitFor(() => {
    expect(screen.getByText("Upload failed")).toBeTruthy();
    expect(
      screen.getByText("Upload is taking longer than expected"),
    ).toBeTruthy();
    expect(screen.getByText("Invitation copied")).toBeTruthy();
    expect(screen.getByText("Lin joined the room")).toBeTruthy();
  });

  const errorToast = toastByText("Upload failed");
  const warningToast = toastByText("Upload is taking longer than expected");
  const successToast = toastByText("Invitation copied");
  const infoToast = toastByText("Lin joined the room");

  expect(errorToast.getAttribute("data-type")).toBe("error");
  expect(warningToast.getAttribute("data-type")).toBe("warning");
  expect(successToast.getAttribute("data-type")).toBe("success");
  expect(infoToast.getAttribute("data-type")).toBe("info");
  expect(errorToast.getAttribute("data-rich-colors")).toBe("true");

  const errorHue = backgroundHue(errorToast);
  const warningHue = backgroundHue(warningToast);
  const successHue = backgroundHue(successToast);
  const infoHue = backgroundHue(infoToast);

  expect(errorHue < 20 || errorHue > 340).toBe(true);
  expect(warningHue).toBeGreaterThan(20);
  expect(warningHue).toBeLessThan(70);
  expect(successHue).toBeGreaterThan(80);
  expect(successHue).toBeLessThan(170);
  expect(infoHue).toBeGreaterThan(180);
  expect(infoHue).toBeLessThan(260);
});
