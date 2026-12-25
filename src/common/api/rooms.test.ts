import { expect, test, vi } from "vitest";
import * as reporting from "@/common/services/error-reporting";
import { FetchAdapter, failureReferences } from "@/common/services/fetch";
import { createRoomIdentity } from "@/common/services/identity";
import { RoomsApi } from "./rooms";

const roomId = "9d6f7281-8ad3-4ecd-a2b5-8a01a73eab41";
const participantId = "183cac1d-78fe-4d42-9871-0ddb2332812c";
const token = "fixture.payload.signature";

function fixture(fetcher: typeof fetch) {
  const identity = createRoomIdentity(null, () => 0);
  return {
    identity,
    rooms: new RoomsApi(
      new FetchAdapter(fetcher, "https://app.invalid"),
      identity,
    ),
  };
}

test("revalidates a stored admission with a Bearer GET and no-store response", async () => {
  const fetcher = vi.fn<typeof fetch>(async () =>
    Response.json({ roomId, participantId }),
  );
  const { rooms } = fixture(fetcher);

  expect(await rooms.verifyMembership(roomId, token)).toEqual([
    { roomId, participantId },
    null,
  ]);
  const [input, init] = fetcher.mock.calls[0];
  expect(String(input)).toBe(
    `https://app.invalid/api/rooms/${roomId}/membership`,
  );
  expect(init?.method).toBe("GET");
  expect(init?.credentials).toBe("omit");
  expect(init?.cache).toBe("no-store");
  expect(init?.redirect).toBe("error");
  expect(new Headers(init?.headers).get("Authorization")).toBe(
    `Bearer ${token}`,
  );
});

test("rejects malformed inputs before contacting the server", async () => {
  const fetcher = vi.fn<typeof fetch>();
  const { rooms } = fixture(fetcher);

  expect(await rooms.verifyMembership("not-a-room", token)).toEqual([
    null,
    "INVALID_INPUT",
  ]);
  expect(await rooms.verifyMembership(roomId, "not-a-jwt")).toEqual([
    null,
    "UNAUTHORIZED",
  ]);
  expect(fetcher).not.toHaveBeenCalled();
});

test("returns server rejection codes and rejects malformed membership bodies", async () => {
  const fetcher = vi.fn<typeof fetch>(async (_input, init) => {
    if (
      new Headers(init?.headers).get("Authorization") ===
      "Bearer rejected.payload.token"
    )
      return Response.json(
        { code: "FORBIDDEN", message: "Permission denied." },
        { status: 403 },
      );
    return Response.json({ roomId });
  });
  const { rooms } = fixture(fetcher);

  expect(await rooms.verifyMembership(roomId, token)).toEqual([
    null,
    "UNAVAILABLE",
  ]);
  expect(
    await rooms.verifyMembership(roomId, "rejected.payload.token"),
  ).toEqual([null, "FORBIDDEN"]);
});

test("records a validated admission from the requested room's join route", async () => {
  const admission = {
    roomId,
    participantId,
    token,
    createdAt: 0,
    expiresAt: 10_000,
    isHost: false,
  };
  const { rooms, identity } = fixture(
    vi.fn<typeof fetch>(async () => Response.json(admission, { status: 201 })),
  );

  expect(
    await rooms.join(roomId, {
      displayName: "Lin",
      turnstileToken: "challenge",
    }),
  ).toEqual([admission, null]);
  expect(identity.read(roomId)).toEqual(admission);
});

test("does not record an admission for a different room", async () => {
  const admission = {
    roomId: crypto.randomUUID(),
    participantId,
    token,
    createdAt: 0,
    expiresAt: 10_000,
    isHost: false,
  };
  const { rooms, identity } = fixture(
    vi.fn<typeof fetch>(async () => Response.json(admission, { status: 201 })),
  );

  const reference = crypto.randomUUID();
  const report = vi.spyOn(reporting, "reportError").mockReturnValue(reference);
  try {
    const result = await rooms.join(roomId, {
      displayName: "Lin",
      turnstileToken: "challenge",
    });
    expect(result).toEqual([null, "UNAVAILABLE"]);
    expect(report).toHaveBeenCalledExactlyOnceWith("join", {
      message: "The server returned a session for a different room.",
    });
    expect(failureReferences.get(result)).toBe(reference);
  } finally {
    report.mockRestore();
  }
  expect(identity.read(roomId)).toBeNull();
  expect(identity.read(admission.roomId)).toBeNull();
});
