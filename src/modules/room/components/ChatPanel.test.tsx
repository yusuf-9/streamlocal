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
import RoomStoreContext from "../contexts/store.context";
import { createRoomStore } from "../store/room.store";
import ChatPanel from "./ChatPanel";

const roomId = "9d6f7281-8ad3-4ecd-a2b5-8a01a73eab41";
const selfId = "183cac1d-78fe-4d42-9871-0ddb2332812c";
const otherId = "2c309fe6-1d2a-4f0d-8a8a-8d8f6a5b4c3d";

const snapshot: RoomSnapshot = {
  room: {
    id: roomId,
    name: "Movie night",
    status: "ACTIVE",
    createdAt: 0,
    expiresAt: 1_000,
    hostParticipantId: selfId,
  },
  selfParticipantId: selfId,
  participants: [
    {
      id: selfId,
      displayName: "Ada",
      status: "CONNECTED",
      joinedAt: 0,
      disconnectedAt: null,
    },
    {
      id: otherId,
      displayName: "Lin",
      status: "CONNECTED",
      joinedAt: 1,
      disconnectedAt: null,
    },
  ],
  messages: [
    {
      id: "d3bd6568-1f94-4b9f-9b8a-4f8d5f8f0f11",
      participantId: otherId,
      clientMessageId: "remote-1",
      displayName: "Lin",
      body: "Watch https://example.com/video and javascript:alert(1)",
      createdAt: 1_000,
    },
    {
      id: "d3bd6568-1f94-4b9f-9b8a-4f8d5f8f0f12",
      participantId: selfId,
      clientMessageId: "self-1",
      displayName: "Ada",
      body: "Hello\nthere",
      createdAt: 2_000,
    },
  ],
  video: null,
  upload: null,
  playback: { status: "IDLE", positionSeconds: 0, updatedAt: 0 },
  participantPlaybacks: [],
  voiceSessions: [],
};

function setup(
  options: {
    connected?: boolean;
    maxLength?: number;
    withHistory?: boolean;
  } = {},
) {
  const store = createRoomStore();
  store
    .getState()
    .applySnapshot(
      options.withHistory === false ? { ...snapshot, messages: [] } : snapshot,
    );
  const sendChat = vi.fn<(body: string, clientMessageId?: string) => void>();
  const view = render(
    <RoomStoreContext.Provider value={store}>
      <ChatPanel
        snapshot={
          options.withHistory === false
            ? { ...snapshot, messages: [] }
            : snapshot
        }
        connected={options.connected ?? true}
        maxLength={options.maxLength ?? 2_000}
        sendChat={sendChat}
      />
    </RoomStoreContext.Provider>,
  );
  return {
    store,
    sendChat,
    ...view,
    log: view.container.querySelector(".chat-log") as HTMLOListElement,
  };
}

afterEach(cleanup);

test("renders history in order with names, timestamps and safe links only", () => {
  const { container, sendChat } = setup();
  expect(sendChat).not.toHaveBeenCalled();
  const messages = [...container.querySelectorAll(".chat-message")];
  expect(messages.map(({ textContent }) => textContent)).toEqual([
    expect.stringContaining("Lin"),
    expect.stringContaining("Ada"),
  ]);
  expect(messages[0].querySelector("a")).toMatchObject({
    target: "_blank",
    rel: "noopener noreferrer nofollow",
    href: "https://example.com/video",
  });
  expect(messages[0].textContent).toContain("javascript:alert(1)");
  expect(screen.getAllByRole("link")).toHaveLength(1);
  expect(
    container.querySelector('time[datetime="1970-01-01T00:00:01.000Z"]'),
  ).not.toBeNull();
  expect(messages[1].textContent).toContain("Hello\nthere");
  expect(screen.getByText("You")).toBeTruthy();
});

test("Enter sends, Shift+Enter adds a newline and an input method composition is not sent", () => {
  const { sendChat } = setup({ withHistory: false });
  const composer = screen.getByLabelText("Message") as HTMLTextAreaElement;
  fireEvent.change(composer, { target: { value: "Hello" } });
  fireEvent.keyDown(composer, { key: "Enter", isComposing: true });
  fireEvent.keyDown(composer, { key: "Enter", keyCode: 229 });
  fireEvent.keyDown(composer, { key: "Enter", shiftKey: true });
  expect(sendChat).not.toHaveBeenCalled();

  fireEvent.keyDown(composer, { key: "Enter" });
  expect(sendChat).toHaveBeenCalledWith("Hello");
  expect(composer.value).toBe("");
});

test("sending is blocked while disconnected but the draft is kept", () => {
  const { sendChat, store } = setup({
    connected: false,
    withHistory: false,
  });
  const composer = screen.getByLabelText("Message");
  fireEvent.change(composer, { target: { value: "Draft" } });
  expect(composer).toHaveProperty("disabled", true);
  expect(screen.getByRole("button", { name: "Send" })).toHaveProperty(
    "disabled",
    true,
  );
  fireEvent.keyDown(composer, { key: "Enter" });
  expect(sendChat).not.toHaveBeenCalled();
  expect((composer as HTMLTextAreaElement).value).toBe("Draft");
  expect(screen.getByPlaceholderText(/sending is paused/)).toBeTruthy();

  act(() => {
    store.getState().queueChat({
      clientMessageId: "failed-1",
      body: "Failed while away",
      displayName: "Ada",
      createdAt: 10,
    });
    store.getState().failChat("failed-1");
  });
  const retry = screen.getByRole("button", { name: "Retry" });
  expect(retry).toHaveProperty("disabled", true);
  fireEvent.click(retry);
  expect(sendChat).not.toHaveBeenCalled();
});

test("rejects an over-limit draft before it reaches the transport", () => {
  const { sendChat } = setup({ maxLength: 5, withHistory: false });
  const composer = screen.getByLabelText("Message");
  expect(composer.getAttribute("aria-describedby")).toContain("chat-help");
  expect(composer.getAttribute("aria-describedby")).toContain("chat-count");
  expect(screen.getByText(/Press Enter to send/)).toBeTruthy();
  fireEvent.change(composer, { target: { value: "sixsix" } });
  expect(screen.getByText("6/5")).toBeTruthy();
  expect(screen.getByText("6/5").getAttribute("aria-label")).toBe(
    "6 of 5 characters used",
  );
  expect(composer.getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByRole("button", { name: "Send" })).toHaveProperty(
    "disabled",
    true,
  );
  fireEvent.keyDown(composer, { key: "Enter" });
  expect(sendChat).not.toHaveBeenCalled();
});

test("shows pending messages dimmed and retries failed messages with the original id", () => {
  const { store, sendChat, container } = setup({ withHistory: false });
  act(() => {
    store.getState().queueChat({
      clientMessageId: "client-1",
      body: "Not yet acknowledged",
      displayName: "Ada",
      createdAt: 10,
    });
  });
  const pending = screen.getByText("Not yet acknowledged").closest("li");
  expect(pending?.className).toContain("chat-message-pending");
  expect(pending?.textContent).toContain("You");

  act(() => store.getState().failChat("client-1"));
  const failed = container.querySelector(".chat-message-failed");
  expect(failed?.className).not.toContain("chat-message-pending");
  expect(failed?.textContent).toContain("Not sent.");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(sendChat).toHaveBeenCalledWith("Not yet acknowledged", "client-1");
});

test("offers a new-message indicator only when the reader has scrolled away", () => {
  const { store, log } = setup();
  Object.defineProperties(log, {
    scrollHeight: { value: 1_000, configurable: true },
    clientHeight: { value: 400, configurable: true },
    scrollTop: { value: 100, writable: true, configurable: true },
  });
  fireEvent.scroll(log);
  act(() => {
    store.getState().queueChat({
      clientMessageId: "client-1",
      body: "Newest",
      displayName: "Ada",
      createdAt: 3_000,
    });
  });
  const jump = screen.getByRole("button", { name: "Jump to 1 new message" });
  expect(jump.textContent).toBe("1 new message");
  fireEvent.scroll(log);
  act(() => {
    store.getState().queueChat({
      clientMessageId: "client-2",
      body: "Another",
      displayName: "Ada",
      createdAt: 4_000,
    });
  });
  expect(jump.textContent).toBe("2 new messages");
  expect(log.scrollTop).toBe(100);
  fireEvent.click(jump);
  expect(log.scrollTop).toBe(log.scrollHeight);
  expect(screen.queryByRole("button", { name: /new message/ })).toBeNull();
});
