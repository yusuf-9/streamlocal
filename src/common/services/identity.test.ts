import { expect, test, vi } from "vitest";
import type { AdmissionResponse } from "@/shared/contracts/http";
import { createRoomIdentity, type RoomStorage } from "./identity";

const roomId = "9d6f7281-8ad3-4ecd-a2b5-8a01a73eab41";
const participantId = "183cac1d-78fe-4d42-9871-0ddb2332812c";

function admission(
  overrides: Partial<AdmissionResponse> = {},
): AdmissionResponse {
  return {
    roomId,
    participantId,
    token: "fixture.payload.signature",
    createdAt: 0,
    expiresAt: 10_000,
    isHost: true,
    ...overrides,
  };
}

function fixtureStorage(): RoomStorage & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
  };
}

test("persists an admission in sessionStorage per room and restores it in a new instance", () => {
  const storage = fixtureStorage();
  const first = createRoomIdentity(storage, () => 100);
  const admissionRecord = admission();
  first.admitted(admissionRecord);

  expect(
    JSON.parse(storage.values.get(`streamlocal.room.${roomId}`) ?? "null"),
  ).toEqual(admissionRecord);
  expect(storage.values.size).toBe(1);
  expect(createRoomIdentity(storage, () => 100).read(roomId)).toEqual(
    admissionRecord,
  );
  expect(
    createRoomIdentity(storage, () => 100).read(crypto.randomUUID()),
  ).toBeNull();
});

test("clears stored admissions only for the requested room", () => {
  const storage = fixtureStorage();
  const identity = createRoomIdentity(storage, () => 100);
  const otherRoomId = crypto.randomUUID();
  identity.admitted(admission());
  identity.admitted(admission({ roomId: otherRoomId }));

  identity.clear(roomId);

  expect(identity.read(roomId)).toBeNull();
  expect(storage.values.has(`streamlocal.room.${roomId}`)).toBe(false);
  expect(createRoomIdentity(storage, () => 100).read(otherRoomId)).toEqual(
    admission({ roomId: otherRoomId }),
  );
});

test("discards malformed, mismatched and expired stored records", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const malformed = fixtureStorage();
    malformed.values.set(`streamlocal.room.${roomId}`, "{");
    expect(createRoomIdentity(malformed, () => 0).read(roomId)).toBeNull();
    expect(malformed.values.size).toBe(0);

    const mismatched = fixtureStorage();
    mismatched.values.set(
      `streamlocal.room.${roomId}`,
      JSON.stringify(admission({ roomId: crypto.randomUUID() })),
    );
    expect(createRoomIdentity(mismatched, () => 0).read(roomId)).toBeNull();
    expect(mismatched.values.size).toBe(0);

    const expired = fixtureStorage();
    expired.values.set(
      `streamlocal.room.${roomId}`,
      JSON.stringify(admission({ expiresAt: 100 })),
    );
    expect(createRoomIdentity(expired, () => 100).read(roomId)).toBeNull();
    expect(expired.values.size).toBe(0);
  } finally {
    warn.mockRestore();
  }
});

test("rejects invalid admissions without recording them", () => {
  const storage = fixtureStorage();
  const identity = createRoomIdentity(storage, () => 0);

  expect(() => identity.admitted(admission({ token: "not a jwt" }))).toThrow(
    "Invalid room admission.",
  );
  expect(identity.read(roomId)).toBeNull();
  expect(storage.values.size).toBe(0);
});

test("keeps a memory fallback when sessionStorage is unavailable or throws", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const memoryOnly = createRoomIdentity(null, () => 0);
    memoryOnly.admitted(admission());
    expect(memoryOnly.read(roomId)).toEqual(admission());
    expect(createRoomIdentity(null, () => 0).read(roomId)).toBeNull();

    const blocked: RoomStorage = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new DOMException("blocked", "QuotaExceededError");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    const fallback = createRoomIdentity(blocked, () => 0);
    fallback.admitted(admission());
    expect(fallback.read(roomId)).toEqual(admission());
    expect(createRoomIdentity(blocked, () => 0).read(roomId)).toBeNull();
    fallback.clear(roomId);
    expect(fallback.read(roomId)).toBeNull();
    expect(warn).toHaveBeenCalled();
  } finally {
    warn.mockRestore();
  }
});

test("discards an expired in-memory admission", () => {
  let now = 0;
  const identity = createRoomIdentity(null, () => now);
  identity.admitted(admission({ expiresAt: 10 }));
  expect(identity.read(roomId)).not.toBeNull();
  now = 10;
  expect(identity.read(roomId)).toBeNull();
});
