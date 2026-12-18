// @vitest-environment jsdom
import { expect, test, vi } from "vitest";
import type { RoomsApi } from "@/common/api/rooms";
import { createRoomIdentity } from "@/common/services/identity";
import { AdmissionChallengeError } from "@/common/services/turnstile";
import type {
  AdmissionResponse,
  ErrorCode,
  Result,
} from "@/shared/contracts/http";
import { AdmissionService } from "./admission";

const roomId = "9d6f7281-8ad3-4ecd-a2b5-8a01a73eab41";
const participantId = "183cac1d-78fe-4d42-9871-0ddb2332812c";
const admission: AdmissionResponse = {
  roomId,
  participantId,
  token: "fixture.payload.signature",
  createdAt: 0,
  expiresAt: 10_000,
  isHost: true,
};

type Create = RoomsApi["create"];
type Join = RoomsApi["join"];
type Verify = RoomsApi["verifyMembership"];

function container(): HTMLElement {
  return document.createElement("div");
}

function fixture({
  challenge = async () => "challenge-token",
  create = async () =>
    [admission, null] as Result<AdmissionResponse, ErrorCode>,
  join = async () =>
    [{ ...admission, isHost: false }, null] as Result<
      AdmissionResponse,
      ErrorCode
    >,
  verify = async () =>
    [{ roomId, participantId }, null] as Awaited<ReturnType<Verify>>,
  stored = false,
  timeoutSignal = () => new AbortController().signal,
}: {
  challenge?: (
    container: HTMLElement,
    siteKey: string,
    signal: AbortSignal,
  ) => Promise<string>;
  create?: Create;
  join?: Join;
  verify?: Verify;
  stored?: boolean;
  timeoutSignal?: (timeoutMs: number) => AbortSignal;
} = {}) {
  const identity = createRoomIdentity(null, () => 100);
  if (stored) identity.admitted(admission);
  const roomsApi = {
    create: vi.fn(create),
    join: vi.fn(join),
    verifyMembership: vi.fn(verify),
  };
  const turnstile = { challenge: vi.fn(challenge) };
  const service = new AdmissionService({
    roomsApi,
    turnstile,
    identity,
    timeoutSignal,
  });
  return { service, roomsApi, turnstile, identity };
}

test("creates a room after a successful challenge", async () => {
  const { service, roomsApi, turnstile, identity } = fixture();
  const widget = container();

  expect(
    await service.admit({
      displayName: "Ada",
      siteKey: "site-key",
      container: widget,
    }),
  ).toEqual({ kind: "admitted", admission });
  expect(turnstile.challenge).toHaveBeenCalledWith(
    widget,
    "site-key",
    expect.any(AbortSignal),
  );
  expect(roomsApi.create).toHaveBeenCalledWith(
    { displayName: "Ada", turnstileToken: "challenge-token" },
    expect.any(AbortSignal),
  );
  expect(identity.read(roomId)).toBeNull();
});

test("joins a room after a successful challenge", async () => {
  const joined = { ...admission, isHost: false };
  const { service, roomsApi } = fixture({
    join: async () => [joined, null],
  });

  expect(
    await service.admit({
      roomId,
      displayName: "Lin",
      siteKey: "site-key",
      container: container(),
    }),
  ).toEqual({ kind: "admitted", admission: joined });
  expect(roomsApi.join).toHaveBeenCalledWith(
    roomId,
    { displayName: "Lin", turnstileToken: "challenge-token" },
    expect.any(AbortSignal),
  );
  expect(roomsApi.create).not.toHaveBeenCalled();
});

test("rejects an invalid display name before starting a challenge", async () => {
  const { service, turnstile, roomsApi } = fixture();

  expect(
    await service.admit({
      displayName: "   ",
      siteKey: "site-key",
      container: container(),
    }),
  ).toEqual({
    kind: "failed",
    message: "Enter a display name with 1 to 30 characters.",
  });
  expect(turnstile.challenge).not.toHaveBeenCalled();
  expect(roomsApi.create).not.toHaveBeenCalled();
});

test("reports join unavailability without treating it as a form error", async () => {
  const { service } = fixture({
    join: async () => [null, "ROOM_UNAVAILABLE"],
  });

  expect(
    await service.admit({
      roomId,
      displayName: "Lin",
      siteKey: "site-key",
      container: container(),
    }),
  ).toEqual({ kind: "unavailable" });
});

test("maps admission error codes to inline catalog messages", async () => {
  const { service } = fixture({
    create: async () => [null, "NAME_TAKEN"],
  });

  expect(
    await service.admit({
      displayName: "Ada",
      siteKey: "site-key",
      container: container(),
    }),
  ).toEqual({
    kind: "failed",
    message: "This display name is already in use.",
  });
});

test("returns the challenge message when Turnstile rejects the attempt", async () => {
  const { service } = fixture({
    challenge: async () => {
      throw new AdmissionChallengeError("rejected");
    },
  });

  expect(
    await service.admit({
      displayName: "Ada",
      siteKey: "site-key",
      container: container(),
    }),
  ).toEqual({
    kind: "failed",
    message: "The security check failed. Try again.",
  });
});

test("logs an Error instance and keeps the admission failure generic", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { service } = fixture({
    challenge: async () => {
      throw new Error("widget cleanup failed");
    },
  });

  expect(
    await service.admit({
      displayName: "Ada",
      siteKey: "site-key",
      container: container(),
    }),
  ).toEqual({
    kind: "failed",
    message: "This service is temporarily unavailable.",
  });
  expect(warn).toHaveBeenCalledWith("Admission failed.", "Error");
  warn.mockRestore();
});

test("logs a non-Error throw without treating it as an Error instance", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const { service } = fixture({
    challenge: async () => {
      throw "private detail";
    },
  });

  expect(
    await service.admit({
      displayName: "Ada",
      siteKey: "site-key",
      container: container(),
    }),
  ).toEqual({
    kind: "failed",
    message: "This service is temporarily unavailable.",
  });
  expect(error).toHaveBeenCalledWith(
    "Admission failed with an unexpected value.",
  );
  error.mockRestore();
});

test("reports a timeout when the admission deadline aborts the request", async () => {
  const deadline = new AbortController();
  const { service } = fixture({
    timeoutSignal: () => deadline.signal,
    create: async (_input, signal) => {
      deadline.abort();
      expect(signal?.aborted).toBe(true);
      return [null, "UNAVAILABLE"];
    },
  });

  expect(
    await service.admit({
      displayName: "Ada",
      siteKey: "site-key",
      container: container(),
    }),
  ).toEqual({ kind: "timed-out" });
});

test("ignores a second admit while an attempt is in flight", async () => {
  let release: (token: string) => void = () => {};
  const { service, turnstile } = fixture({
    challenge: () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  });

  const first = service.admit({
    displayName: "Ada",
    siteKey: "site-key",
    container: container(),
  });
  expect(
    await service.admit({
      displayName: "Bea",
      siteKey: "site-key",
      container: container(),
    }),
  ).toEqual({ kind: "busy" });
  expect(turnstile.challenge).toHaveBeenCalledTimes(1);
  release("challenge-token");
  expect(await first).toEqual({ kind: "admitted", admission });
});

test("cancels an in-flight admission so a stale response cannot claim identity", async () => {
  let settle: (value: Result<AdmissionResponse, ErrorCode>) => void = () => {};
  const pending = new Promise<Result<AdmissionResponse, ErrorCode>>(
    (resolve) => {
      settle = resolve;
    },
  );
  const { service, roomsApi, identity } = fixture({
    create: () => pending,
  });

  const attempt = service.admit({
    displayName: "Ada",
    siteKey: "site-key",
    container: container(),
  });
  await vi.waitFor(() => expect(roomsApi.create).toHaveBeenCalled());
  const signal = vi.mocked(roomsApi.create).mock.calls[0]?.[1];
  service.cancelAdmission();
  expect(signal?.aborted).toBe(true);
  settle([admission, null]);
  expect(await attempt).toEqual({ kind: "cancelled" });
  expect(identity.read(roomId)).toBeNull();
});

test("reads a stored admission for room entry", () => {
  const { service } = fixture({ stored: true });
  expect(service.storedAdmission(roomId)).toEqual(admission);
  expect(service.storedAdmission(crypto.randomUUID())).toBeNull();
});

test("admits a matching stored membership", async () => {
  const { service, roomsApi, identity } = fixture({ stored: true });

  expect(await service.revalidateStoredAdmission(roomId)).toEqual({
    kind: "admitted",
    admission,
  });
  expect(roomsApi.verifyMembership).toHaveBeenCalledWith(
    roomId,
    admission.token,
    expect.any(AbortSignal),
  );
  expect(identity.read(roomId)).toEqual(admission);
});

test.each(["FORBIDDEN", "UNAUTHORIZED", "INVALID_INPUT"] as const)(
  "clears a stored admission on definitive rejection %s",
  async (code) => {
    const { service, identity } = fixture({
      stored: true,
      verify: async () => [null, code],
    });

    expect(await service.revalidateStoredAdmission(roomId)).toEqual({
      kind: "rejected",
    });
    expect(identity.read(roomId)).toBeNull();
  },
);

test("treats a mismatched membership response as a rejected session", async () => {
  const { service, identity } = fixture({
    stored: true,
    verify: async () => [{ roomId, participantId: crypto.randomUUID() }, null],
  });

  expect(await service.revalidateStoredAdmission(roomId)).toEqual({
    kind: "rejected",
  });
  expect(identity.read(roomId)).toBeNull();
});

test("clears identity and reports unavailable when the room is gone", async () => {
  const { service, identity } = fixture({
    stored: true,
    verify: async () => [null, "ROOM_UNAVAILABLE"],
  });

  expect(await service.revalidateStoredAdmission(roomId)).toEqual({
    kind: "unavailable",
  });
  expect(identity.read(roomId)).toBeNull();
});

test("keeps the stored admission on a transient revalidation failure", async () => {
  const { service, identity } = fixture({
    stored: true,
    verify: async () => [null, "UNAVAILABLE"],
  });

  expect(await service.revalidateStoredAdmission(roomId)).toEqual({
    kind: "admitted",
    admission,
  });
  expect(identity.read(roomId)).toEqual(admission);
});

test("keeps the stored admission when revalidation throws unexpectedly", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { service, identity } = fixture({
    stored: true,
    verify: async () => {
      throw new Error("offline");
    },
  });

  expect(await service.revalidateStoredAdmission(roomId)).toEqual({
    kind: "admitted",
    admission,
  });
  expect(identity.read(roomId)).toEqual(admission);
  expect(warn).toHaveBeenCalledWith("Room session could not be revalidated.");
  warn.mockRestore();
});

test("keeps the stored admission when revalidation throws a non-Error value", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { service, identity } = fixture({
    stored: true,
    verify: async () => {
      throw "private detail";
    },
  });

  expect(await service.revalidateStoredAdmission(roomId)).toEqual({
    kind: "admitted",
    admission,
  });
  expect(identity.read(roomId)).toEqual(admission);
  expect(warn).toHaveBeenCalledWith("Room session could not be revalidated.");
  warn.mockRestore();
});

test("returns none when no stored admission exists", async () => {
  const { service, roomsApi } = fixture();
  expect(await service.revalidateStoredAdmission(roomId)).toEqual({
    kind: "none",
  });
  expect(roomsApi.verifyMembership).not.toHaveBeenCalled();
});

test("aborts in-flight revalidation without applying a stale membership", async () => {
  let settle: (value: Awaited<ReturnType<Verify>>) => void = () => {};
  const pending = new Promise<Awaited<ReturnType<Verify>>>((resolve) => {
    settle = resolve;
  });
  const { service, roomsApi, identity } = fixture({
    stored: true,
    verify: () => pending,
  });

  const attempt = service.revalidateStoredAdmission(roomId);
  await vi.waitFor(() => expect(roomsApi.verifyMembership).toHaveBeenCalled());
  const signal = vi.mocked(roomsApi.verifyMembership).mock.calls[0]?.[2];
  service.cancelRevalidation();
  expect(signal?.aborted).toBe(true);
  settle([{ roomId, participantId }, null]);
  expect(await attempt).toEqual({ kind: "cancelled" });
  expect(identity.read(roomId)).toEqual(admission);
});

test("clears stored identity when an established room becomes unavailable", () => {
  const { service, identity } = fixture({ stored: true });
  service.rejectUnavailableSession(roomId);
  expect(identity.read(roomId)).toBeNull();
});
