import { expect, test } from "vitest";
import { RoomAuthorization, type AuthorizationView } from "./authorization";

const principal = { roomId: "room", participantId: "participant" };
const view = {
  room: {
    id: "room",
    name: "Movie night",
    status: "ACTIVE",
    hostParticipantId: "participant",
    createdAt: 100,
    expiresAt: 1000,
  },
  participant: {
    id: "participant",
    status: "DISCONNECTED",
    disconnectedAt: 400,
  },
} satisfies AuthorizationView;

test("membership uses current lifecycle, scope and grace", () => {
  const auth = new RoomAuthorization(100);
  expect(auth.member(principal, view, 499)).toBe(true);
  expect(auth.member(principal, view, 500)).toBe(false);
  expect(
    auth.member(
      principal,
      { ...view, room: { ...view.room, status: "TERMINATING" } },
      499,
    ),
  ).toBe(false);
  expect(auth.member({ ...principal, roomId: "other" }, view, 499)).toBe(false);
  expect(
    auth.member(
      principal,
      {
        ...view,
        participant: {
          id: "participant",
          status: "LEFT",
          disconnectedAt: null,
        },
      },
      499,
    ),
  ).toBe(false);
  expect(
    auth.member(
      principal,
      {
        ...view,
        participant: {
          id: "participant",
          status: "CONNECTED",
          disconnectedAt: null,
        },
      },
      1000,
    ),
  ).toBe(false);
});

test("grant delivery requires an active upload owned by the current host", () => {
  const auth = new RoomAuthorization(100);
  const upload = { participantId: "participant", status: "UPLOADING" as const };
  for (const status of ["PROCESSING", "INTERRUPTED", "COMPLETED"] as const) {
    expect(
      auth.canDeliverGrant(principal, view, { ...upload, status }, 499),
    ).toBe(false);
  }
  expect(auth.canDeliverGrant(principal, view, upload, 499)).toBe(true);
  expect(
    auth.canDeliverGrant(
      principal,
      { ...view, room: { ...view.room, hostParticipantId: "successor" } },
      upload,
      499,
    ),
  ).toBe(false);
  expect(
    auth.canDeliverGrant(
      principal,
      view,
      { ...upload, participantId: "prior-host" },
      499,
    ),
  ).toBe(false);
  expect(
    auth.canDeliverGrant(
      principal,
      view,
      { ...upload, status: "DISCARDING" },
      499,
    ),
  ).toBe(false);
});
