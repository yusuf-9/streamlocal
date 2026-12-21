// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { RoomSnapshot } from "@/shared/contracts/domain";
import RoomSidebar from "./RoomSidebar";

const snapshot: RoomSnapshot = {
  room: {
    id: "9d6f7281-8ad3-4ecd-a2b5-8a01a73eab41",
    name: "Movie night",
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

const otherId = "2c309fe6-1d2a-4f0d-8a8a-8d8f6a5b4c3d";

function stubCompactMedia(matches: boolean) {
  const listeners = new Set<() => void>();
  const query = {
    matches,
    media: "(max-width: 700px)",
    addEventListener: (_event: string, listener: () => void) => {
      listeners.add(listener);
    },
    removeEventListener: (_event: string, listener: () => void) => {
      listeners.delete(listener);
    },
  };
  vi.stubGlobal(
    "matchMedia",
    vi.fn().mockImplementation(() => query),
  );
  return {
    setMatches(next: boolean) {
      query.matches = next;
      for (const listener of listeners) listener();
    },
  };
}

function sidebar(next: RoomSnapshot) {
  return (
    <RoomSidebar
      snapshot={next}
      participants={<h2>Participants (1/20)</h2>}
      chat={() => <label htmlFor="draft">Message</label>}
    />
  );
}

test("counts only remote messages that arrive while Chat is hidden", () => {
  stubCompactMedia(true);
  const view = render(sidebar(snapshot));
  view.rerender(
    sidebar({
      ...snapshot,
      messages: [
        {
          id: "d3bd6568-1f94-4b9f-9b8a-4f8d5f8f0f11",
          participantId: snapshot.selfParticipantId,
          clientMessageId: "self-1",
          displayName: "Ada",
          body: "Mine",
          createdAt: 1_000,
        },
        {
          id: "d3bd6568-1f94-4b9f-9b8a-4f8d5f8f0f12",
          participantId: otherId,
          clientMessageId: "remote-1",
          displayName: "Lin",
          body: "Hello",
          createdAt: 2_000,
        },
      ],
    }),
  );
  expect(screen.getByRole("tab", { name: /1 unread/ })).toBeTruthy();
  const participants = screen.getByRole("tab", { name: /Participants/ });
  fireEvent.click(participants);
  fireEvent.keyDown(participants, { key: "Home" });
  expect(screen.getByRole("tab", { name: /1 unread/ })).toBeTruthy();
  fireEvent.click(screen.getByRole("tab", { name: /1 unread/ }));
  expect(screen.getByRole("tab", { name: "Chat" })).toBeTruthy();
  expect(screen.queryByText(/unread/)).toBeNull();
});

test("returns to the Participants tab when the layout becomes compact", () => {
  const media = stubCompactMedia(false);
  render(sidebar(snapshot));
  expect(screen.queryByRole("tab")).toBeNull();
  act(() => media.setMatches(true));
  fireEvent.click(screen.getByRole("tab", { name: "Chat" }));
  act(() => media.setMatches(false));
  expect(screen.queryByRole("tab")).toBeNull();
  act(() => media.setMatches(true));
  const tabs = screen.getAllByRole("tab");
  expect(tabs[0]?.getAttribute("aria-selected")).toBe("true");
  expect(document.getElementById("Chat-panel")?.hidden).toBe(true);
});
