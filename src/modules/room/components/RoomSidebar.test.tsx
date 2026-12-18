// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { RoomSnapshot } from "@/shared/contracts/domain";
import RoomSidebar from "./RoomSidebar";

const snapshot: RoomSnapshot = {
  room: {
    id: "9d6f7281-8ad3-4ecd-a2b5-8a01a73eab41",
    status: "ACTIVE",
    createdAt: 0,
    expiresAt: 86_400_000,
    hostParticipantId: "183cac1d-78fe-4d42-9871-0ddb2332812c",
  },
  selfParticipantId: "183cac1d-78fe-4d42-9871-0ddb2332812c",
  participants: [
    {
      id: "183cac1d-78fe-4d42-9871-0ddb2332812c",
      displayName: "Ada",
      status: "CONNECTED",
      joinedAt: 0,
      disconnectedAt: null,
    },
  ],
  messages: [],
  video: null,
  upload: null,
  playback: { status: "IDLE", positionSeconds: 0, updatedAt: 0 },
  participantPlaybacks: [],
  voiceSessions: [],
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("selects the participants tab first on a compact screen", () => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn().mockReturnValue({
      matches: true,
      media: "(max-width: 700px)",
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  );
  render(
    <RoomSidebar
      snapshot={snapshot}
      participants={<h2>Participants (1/20)</h2>}
      chat={() => <label htmlFor="draft">Message</label>}
    />,
  );
  const tabs = screen.getAllByRole("tab");
  expect(tabs.map((tab) => tab.textContent)).toEqual([
    "Participants (1)",
    "Chat",
  ]);
  expect(tabs[0]?.getAttribute("aria-selected")).toBe("true");
  expect(
    screen.getByRole("heading", { name: "Participants (1/20)" }),
  ).toBeTruthy();
  expect(document.getElementById("Chat-panel")?.hidden).toBe(true);
});
