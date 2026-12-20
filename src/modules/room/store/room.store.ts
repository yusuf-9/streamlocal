import { createStore, type StoreApi } from "zustand/vanilla";
import type {
  ChatMessage,
  ParticipantPlayback,
  RoomSnapshot,
  VoiceSession,
} from "@/shared/contracts/domain";
import type { ServerMessage } from "@/shared/contracts/realtime";

type MembershipEvent = Extract<
  ServerMessage,
  {
    type:
      | "participant.joined"
      | "participant.connected"
      | "participant.disconnected"
      | "participant.left"
      | "host.changed";
  }
>;

export type ChatDeliveryState = "PENDING" | "FAILED";

/**
 * A message composed in this browser that the server has not acknowledged yet.
 * Pending and failed messages live only in memory and are never persisted.
 */
export interface OutboundChatMessage {
  readonly clientMessageId: string;
  readonly body: string;
  readonly displayName: string;
  readonly createdAt: number;
  readonly delivery: ChatDeliveryState;
}

export interface NewChatMessage {
  readonly clientMessageId: string;
  readonly body: string;
  readonly displayName: string;
  readonly createdAt: number;
}

export interface RoomState {
  readonly snapshot: RoomSnapshot | null;
  readonly outbox: readonly OutboundChatMessage[];
  applySnapshot(snapshot: RoomSnapshot): void;
  applyMembership(event: MembershipEvent): void;
  applyChatMessage(message: ChatMessage): void;
  applyPosition(report: ParticipantPlayback): void;
  applyVoice(session: VoiceSession, removed?: boolean): void;
  queueChat(message: NewChatMessage): void;
  failChat(clientMessageId: string): void;
  reset(): void;
}

/**
 * Creates an isolated room projection. Reconnection replaces server-derived
 * data wholesale, then incremental events update the current projection.
 * Authoritative messages reconcile or evict matching in-memory outbox entries.
 */
export function createRoomStore(): StoreApi<RoomState> {
  return createStore<RoomState>()((set) => ({
    snapshot: null,
    outbox: [],

    // Reconnect may be the first evidence that a pending send succeeded.
    applySnapshot: (snapshot) =>
      set(({ outbox }) => ({
        snapshot,
        outbox: outbox.filter(
          ({ clientMessageId }) =>
            !snapshot.messages.some(
              (message) =>
                message.participantId === snapshot.selfParticipantId &&
                message.clientMessageId === clientMessageId,
            ),
        ),
      })),

    applyMembership: (event) =>
      set(({ snapshot }) =>
        snapshot ? { snapshot: reduceMembership(snapshot, event) } : {},
      ),

    // An acknowledgement and its broadcast can arrive in either order.
    applyChatMessage: (message) =>
      set(({ snapshot, outbox }) => {
        if (!snapshot) return {};
        const exists = snapshot.messages.some(({ id }) => id === message.id);
        return {
          snapshot: exists
            ? snapshot
            : { ...snapshot, messages: [...snapshot.messages, message] },
          outbox: outbox.filter(
            ({ clientMessageId }) =>
              message.participantId !== snapshot.selfParticipantId ||
              clientMessageId !== message.clientMessageId,
          ),
        };
      }),

    applyPosition: (report) =>
      set(({ snapshot }) =>
        snapshot
          ? {
              snapshot: {
                ...snapshot,
                participantPlaybacks: [
                  ...snapshot.participantPlaybacks.filter(
                    (entry) => entry.participantId !== report.participantId,
                  ),
                  report,
                ],
              },
            }
          : {},
      ),

    // An event for a departed participant cannot restore their session.
    applyVoice: (session, removed) =>
      set(({ snapshot }) => {
        if (
          !snapshot ||
          !snapshot.participants.some(({ id }) => id === session.participantId)
        )
          return {};
        return {
          snapshot: {
            ...snapshot,
            voiceSessions: [
              ...snapshot.voiceSessions.filter(
                ({ participantId }) => participantId !== session.participantId,
              ),
              ...(removed ? [] : [session]),
            ],
          },
        };
      }),

    // A retry reuses its original client ID and replaces the failed row.
    queueChat: (message) =>
      set(({ outbox }) => ({
        outbox: [
          ...outbox.filter(
            ({ clientMessageId }) =>
              clientMessageId !== message.clientMessageId,
          ),
          { ...message, delivery: "PENDING" },
        ],
      })),

    failChat: (clientMessageId) =>
      set(({ outbox }) => ({
        outbox: outbox.map((message) =>
          message.clientMessageId === clientMessageId
            ? { ...message, delivery: "FAILED" }
            : message,
        ),
      })),

    reset: () => set({ snapshot: null, outbox: [] }),
  }));
}

/**
 * Applies membership frames without deriving host or participant authority on
 * the client. Disconnected reservations stay visible until the server removes them.
 */
function reduceMembership(
  snapshot: RoomSnapshot,
  event: MembershipEvent,
): RoomSnapshot {
  const { participants } = snapshot;
  switch (event.type) {
    case "host.changed":
      return {
        ...snapshot,
        room: {
          ...snapshot.room,
          hostParticipantId: event.payload.participantId,
        },
      };
    case "participant.joined":
      return { ...snapshot, participants: [...participants, event.payload] };
    case "participant.left":
      return {
        ...snapshot,
        participantPlaybacks: snapshot.participantPlaybacks.filter(
          (entry) => entry.participantId !== event.payload.participantId,
        ),
        voiceSessions: snapshot.voiceSessions.filter(
          ({ participantId }) => participantId !== event.payload.participantId,
        ),
        participants: participants.filter(
          ({ id }) => id !== event.payload.participantId,
        ),
      };
    case "participant.connected":
    case "participant.disconnected":
      return {
        ...snapshot,
        participants: participants.map((member) => {
          if (member.id !== event.payload.participantId) return member;
          return event.type === "participant.connected"
            ? { ...member, status: "CONNECTED", disconnectedAt: null }
            : {
                ...member,
                status: "DISCONNECTED",
                disconnectedAt: event.payload.disconnectedAt,
              };
        }),
      };
  }
}
