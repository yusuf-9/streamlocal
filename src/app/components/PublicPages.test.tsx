// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, test } from "vitest";
import type { PublicSettings } from "@/shared/config/settings";
import About from "./About";
import Privacy from "./Privacy";
import Terms from "./Terms";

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

afterEach(cleanup);

function renderPage(page: ReactNode) {
  return render(<MemoryRouter>{page}</MemoryRouter>);
}

test("about explains hosting, limits, compatibility and open source", () => {
  renderPage(<About settings={settings} />);
  expect(
    screen.getByRole("heading", { name: "About Streamlocal" }),
  ).toBeTruthy();
  expect(screen.getAllByText(/MIT License/).length).toBeGreaterThan(0);
  expect(screen.getByText(/up to 20 participants/)).toBeTruthy();
  expect(screen.getAllByText(/no quality loss/i).length).toBeGreaterThan(0);
  expect(screen.getByText(/copied without transcoding/)).toBeTruthy();
  expect(
    screen.getByText(/refreshing this tab restores your session/i),
  ).toBeTruthy();
  expect(screen.getByText(/made by Yusuf/i)).toBeTruthy();
  expect(
    screen.getByRole("link", { name: /github.com\/yusuf-9/i }),
  ).toBeTruthy();
});

test("privacy explains visibility, Cloudflare processing, retention and storage", () => {
  renderPage(<Privacy />);
  expect(screen.getByRole("heading", { name: "Privacy" })).toBeTruthy();
  expect(screen.getAllByText(/Cloudflare/).length).toBeGreaterThan(0);
  expect(screen.getAllByText(/deletion/i).length).toBeGreaterThan(0);
  expect(screen.getByText(/kept in this tab’s sessionStorage/i)).toBeTruthy();
  expect(
    screen.getByText(/not saved to localStorage or cookies/i),
  ).toBeTruthy();
  expect(screen.getByText(/streamlocal\.theme/)).toBeTruthy();
  expect(screen.getByText(/anonymous daily totals/i)).toBeTruthy();
  expect(screen.getByText(/room ID and country/i)).toBeTruthy();
  expect(screen.getByText(/30 days/i)).toBeTruthy();
  expect(screen.getByText(/not recorded/i)).toBeTruthy();
});

test("terms covers acceptable use, copyright and service limits", () => {
  renderPage(<Terms />);
  expect(screen.getByRole("heading", { name: "Terms of use" })).toBeTruthy();
  expect(screen.getByText(/harass/i)).toBeTruthy();
  expect(screen.getAllByText(/MIT License/).length).toBeGreaterThan(0);
  expect(screen.getByText(/provided as is/i)).toBeTruthy();
});
