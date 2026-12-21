// @vitest-environment jsdom
import { expect, test, vi } from "vitest";
import { RoomsApi } from "@/common/api/rooms";
import { FetchAdapter } from "@/common/services/fetch";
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
  const { service, roomsApi, turnstile } = fixture();
  const widget = container();

  expect(
    await service.admit({
      name: "Movie night",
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
    {
      name: "Movie night",
      displayName: "Ada",
      turnstileToken: "challenge-token",
    },
    expect.any(AbortSignal),
  );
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

test("logs an Error instance and identifies the challenge stage", async () => {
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
    message: "The browser could not complete the security check. Try again.",
  });
  expect(warn).toHaveBeenCalledWith("Admission failed.", "Error");
  warn.mockRestore();
});

test("keeps provider-controlled error names out of admission diagnostics", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const { service } = fixture({
      challenge: async () => {
        throw Object.assign(new Error(), { name: "private detail" });
      },
    });
    const result = await service.admit({
      displayName: "Ada",
      siteKey: "key",
      container: container(),
    });
    expect(result.kind).toBe("failed");
    expect(warn).toHaveBeenCalledWith("Admission failed.", "Error");
  } finally {
    warn.mockRestore();
  }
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
    message: "The browser could not complete the security check. Try again.",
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

test.each(["active", "cancelled"])(
  "persists a valid POST response only for an active admission (%s)",
  async (state) => {
    // Simulate a completed response that reaches the API after cancellation.
    let settle!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      settle = resolve;
    });
    const fetcher = vi.fn<typeof fetch>(() => pending);
    const clock = () => 100;
    const records = new Map<string, string>();
    const storage = {
      getItem: (key: string) => records.get(key) ?? null,
      setItem: (key: string, value: string) => records.set(key, value),
      removeItem: (key: string) => records.delete(key),
    };
    const identity = createRoomIdentity(storage, clock);
    const http = new FetchAdapter(fetcher, "https://app.invalid");
    const service = new AdmissionService({
      identity,
      roomsApi: new RoomsApi(http, identity),
      turnstile: { challenge: async () => "challenge-token" },
    });

    const attempt = service.admit({
      name: "Movie night",
      displayName: "Ada",
      siteKey: "site-key",
      container: container(),
    });
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    const request = fetcher.mock.calls[0][1];
    expect(request?.method).toBe("POST");
    if (state === "cancelled") service.cancelAdmission();
    expect(request?.signal?.aborted).toBe(state === "cancelled");
    settle(Response.json(admission, { status: 201 }));

    const result = await attempt;
    const restored = createRoomIdentity(storage, clock);
    if (state === "cancelled") {
      expect(result).toEqual({ kind: "cancelled" });
      expect(records.size).toBe(0);
      expect(identity.read(roomId)).toBeNull();
      expect(restored.read(roomId)).toBeNull();
    } else {
      expect(result).toEqual({ kind: "admitted", admission });
      expect(identity.read(roomId)).toEqual(admission);
      expect(restored.read(roomId)).toEqual(admission);
    }
  },
);

test("cancelling before a challenge settles allows immediate retry without submitting the stale token", async () => {
  const { service, roomsApi } = fixture();
  const input = { displayName: "Ada", siteKey: "key", container: container() };
  const stale = service.admit(input);
  service.cancelAdmission();
  const retry = service.admit(input);

  expect(await stale).toEqual({ kind: "cancelled" });
  expect(await retry).toEqual({ kind: "admitted", admission });
  expect(roomsApi.create).toHaveBeenCalledOnce();
});

test("a cancelled challenge resolving late never submits a join", async () => {
  const { service, roomsApi } = fixture();
  const stale = service.admit({
    roomId,
    displayName: "Ada",
    siteKey: "key",
    container: container(),
  });
  service.cancelAdmission();
  expect(await stale).toEqual({ kind: "cancelled" });
  expect(roomsApi.join).not.toHaveBeenCalled();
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

test("a membership deadline aborts the request and delegates to socket recovery", async () => {
  const deadline = new AbortController();
  const { service, identity, roomsApi } = fixture({
    stored: true,
    timeoutSignal: () => deadline.signal,
    verify: async () => {
      deadline.abort();
      return [null, "UNAUTHORIZED"];
    },
  });

  const result = await service.revalidateStoredAdmission(roomId);
  expect(roomsApi.verifyMembership.mock.calls[0]?.[2]?.aborted).toBe(true);
  expect(result).toEqual({ kind: "admitted", admission });
  expect(identity.read(roomId)).toEqual(admission);
});

test("a rejected membership fetch after timeout keeps socket recovery available", async () => {
  const deadline = new AbortController();
  const { service, identity } = fixture({
    stored: true,
    timeoutSignal: () => deadline.signal,
    verify: async () => {
      deadline.abort();
      throw deadline.signal.reason;
    },
  });
  expect(await service.revalidateStoredAdmission(roomId)).toEqual({
    kind: "admitted",
    admission,
  });
  expect(identity.read(roomId)).toEqual(admission);
});

test("a new lookup with no stored admission supersedes an older membership request", async () => {
  const { service, identity } = fixture({
    stored: true,
    verify: async () => [null, "UNAUTHORIZED"],
  });
  const previous = service.revalidateStoredAdmission(roomId);
  expect(await service.revalidateStoredAdmission(participantId)).toEqual({
    kind: "none",
  });
  expect(await previous).toEqual({ kind: "cancelled" });
  expect(identity.read(roomId)).toEqual(admission);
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

test.each([
  [
    async () =>
      Response.json(
        {
          code: "UNAVAILABLE",
          message:
            "The security check timed out during verification. Try again.",
        },
        { status: 503 },
      ),
    "The security check timed out during verification. Try again.",
  ],
  [
    async () =>
      Response.json(
        { code: "UNAVAILABLE", message: "private detail" },
        { status: 503 },
      ),
    "The room could not confirm your entry. Try again.",
  ],
  [
    async () => new Response("private"),
    "The server returned an unreadable response. Try again.",
  ],
  [
    async () => {
      throw new TypeError("private");
    },
    "The request could not reach the server. Check your connection and try again.",
  ],
])(
  "preserves only safe join failure details (%#)",
  async (fetcher, message) => {
    const identity = createRoomIdentity();
    const service = new AdmissionService({
      identity,
      turnstile: { challenge: async () => "challenge-token" },
      roomsApi: new RoomsApi(
        new FetchAdapter(fetcher, "https://app.invalid"),
        identity,
      ),
    });
    await expect(
      service.admit({
        roomId,
        displayName: "Ada",
        siteKey: "site",
        container: container(),
      }),
    ).resolves.toMatchObject({ kind: "failed", message });
  },
);
