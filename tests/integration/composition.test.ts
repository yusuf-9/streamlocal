import {
  ExpiredChallengeError,
  TurnstileUpstreamError,
} from "../../worker/services/turnstile";
import { SessionService } from "../../worker/core/auth";
import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { expect, test, vi } from "vitest";
import worker, { Room } from "../../worker";
import { createWorker } from "../../worker/factory";
import { createRoomServices } from "../../worker/core/rooms/factory";
import {
  CREATE_AND_JOIN_PATH,
  membershipPath,
  socketPath,
} from "../../src/shared/contracts/paths";
import {
  parseServerFrame,
  type ServerMessage,
} from "../../src/shared/contracts/realtime";
import { admissionResponseSchema } from "../../src/shared/contracts/http";
import { FIXTURE_SECRET, NOW } from "./worker";

const origin = "https://example.invalid";
const assetBindings = () => ({
  ROOMS: env.ROOMS,
  ASSETS: {
    fetch: async (request: RequestInfo | URL) =>
      new Response(new URL(new Request(request).url).pathname),
  },
  JWT_SECRET: "",
});
const admission = () =>
  new Request(origin + CREATE_AND_JOIN_PATH, {
    method: "POST",
    body: JSON.stringify({
      name: "Movie night",
      displayName: "Creator",
      turnstileToken: "fixture",
    }),
  });

test("production public pages, room shell and legacy rejection require no credentials", async () => {
  const bindings = assetBindings();
  for (const path of ["/", "/terms", "/about", "/privacy"]) {
    const response = await worker.fetch(new Request(origin + path), bindings);
    expect(await response.text()).toBe(path);
  }
  const shell = await worker.fetch(
    new Request(origin + "/room/" + crypto.randomUUID()),
    bindings,
  );
  expect(shell.headers.get("X-Robots-Tag")).toBe("noindex");
  expect(shell.headers.get("X-Frame-Options")).toBe("DENY");
  expect(await shell.text()).toBe("/room-shell");
  expect(
    (await worker.fetch(new Request(origin + "/api/_dev/rooms"), bindings))
      .status,
  ).toBe(404);
  expect((await worker.fetch(admission(), bindings)).status).toBe(503);
});

test("unexpected configuration throws return a sanitized unavailable response", async () => {
  const bindings = {
    ...assetBindings(),
    get JWT_SECRET(): string {
      throw { detail: "private fixture" };
    },
  };
  const diagnostic = vi
    .spyOn(console, "error")
    .mockImplementation(() => undefined);
  try {
    const response = await worker.fetch(admission(), bindings);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: "UNAVAILABLE" });
    expect(diagnostic).toHaveBeenCalledExactlyOnceWith(
      "Unexpected Worker configuration failure.",
    );
  } finally {
    diagnostic.mockRestore();
  }
});

test("missing provider credentials fail independently of admission and membership", async () => {
  const bindings = { ...assetBindings(), JWT_SECRET: FIXTURE_SECRET };
  const verify = vi.fn(async () => true);
  const ids = [crypto.randomUUID(), crypto.randomUUID()];
  const randomId = vi
    .fn()
    .mockReturnValueOnce(ids[0])
    .mockReturnValueOnce(ids[1]);
  const local = createWorker({
    clock: () => NOW,
    randomId,
    turnstile: { verify },
  });
  const created = await local.fetch(admission(), bindings);
  const host = admissionResponseSchema.parse(await created.json());
  expect(host.participantId).toBe(ids[0]);
  expect(host.roomId).toBe(ids[1]);
  expect(verify).toHaveBeenCalledOnce();
  const missing = createWorker({ clock: () => NOW });
  expect((await missing.fetch(admission(), bindings)).status).toBe(503);
  const check = () =>
    missing.fetch(
      new Request(origin + membershipPath(host.roomId), {
        headers: { Authorization: "Bearer " + host.token },
      }),
      bindings,
    );
  expect((await check()).status).toBe(200);
  const upgraded = await missing.fetch(
    new Request(origin + socketPath(host.roomId), {
      headers: {
        Upgrade: "websocket",
        Origin: origin,
        "Sec-WebSocket-Protocol": "room-v1, " + host.token,
      },
    }),
    bindings,
  );
  const client = upgraded.webSocket;
  if (!client) throw new Error("Expected WebSocket");
  const frames: ServerMessage[] = [];
  client.addEventListener("message", ({ data }) => {
    const frame = parseServerFrame(data);
    if (frame) frames.push(frame);
  });
  client.accept();
  try {
    await expect.poll(() => frames[0]?.type).toBe("room.snapshot");
    await runInDurableObject(
      env.ROOMS.getByName(host.roomId),
      async (_room, context) => {
        const services = createRoomServices(
          context,
          { ...bindings, MEDIA: env.MEDIA },
          { clock: () => NOW },
        );
        const [server] = context.getWebSockets(host.participantId);
        for (const type of [
          "voice.publisher.session.create",
          "voice.turn.credentials",
        ]) {
          await services.commands.dispatch(
            server,
            JSON.stringify({ type, requestId: type, payload: {} }),
          );
        }
        await services.commands.dispatch(
          server,
          JSON.stringify({
            type: "chat.send",
            requestId: "chat",
            payload: { body: "hello", clientMessageId: "one" },
          }),
        );
      },
    );
    await expect.poll(() => frames.length).toBe(4);
    expect(frames.slice(1)).toMatchObject([
      {
        type: "error",
        requestId: "voice.publisher.session.create",
        payload: { code: "UNAVAILABLE" },
      },
      {
        type: "error",
        requestId: "voice.turn.credentials",
        payload: { code: "UNAVAILABLE" },
      },
      { type: "chat.sent", requestId: "chat" },
    ]);
  } finally {
    client.close();
  }
  expect((await check()).status).toBe(200);
});

test("the production Room prototype has only the approved platform and RPC methods", () => {
  expect(Object.getOwnPropertyNames(Room.prototype).sort()).toEqual(
    [
      "constructor",
      "create",
      "invitation",
      "join",
      "checkMembership",
      "authorizeMedia",
      "fetch",
      "webSocketMessage",
      "webSocketClose",
      "webSocketError",
      "alarm",
    ].sort(),
  );
});

test.each([
  ["verify", "The server could not complete the security check. Try again."],
  ["create", "The server could not create the room. Try again."],
  ["session", "The room reserved your place but could not issue your session."],
])(
  "distinguishes a failure at %s without including private details",
  async (stage, message) => {
    const fail = () => {
      throw "private fixture";
    };
    const bindings = { ...assetBindings(), JWT_SECRET: FIXTURE_SECRET };
    const local = createWorker({
      clock: () => NOW,
      turnstile: { verify: async () => (stage === "verify" ? fail() : true) },
    });
    const issue = vi.spyOn(SessionService.prototype, "issue");
    if (stage === "session") issue.mockImplementationOnce(fail);
    const rooms = stage === "create" ? { getByName: fail } : bindings.ROOMS;
    try {
      const response = await local.fetch(admission(), {
        ...bindings,
        ROOMS: rooms,
      });
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ code: "UNAVAILABLE", message });
    } finally {
      issue.mockRestore();
    }
  },
);

test.each([
  [
    new ExpiredChallengeError(),
    403,
    "CHALLENGE_FAILED",
    "The security check expired or was already used. Try again.",
  ],
  [
    new TurnstileUpstreamError("verificationTimeout", { cause: "private" }),
    503,
    "UNAVAILABLE",
    "The security check timed out during verification. Try again.",
  ],
])(
  "distinguishes verification rejection and timeout %#",
  async (error, status, code, message) => {
    const local = createWorker({
      turnstile: {
        verify: async () => {
          throw error;
        },
      },
    });
    const response = await local.fetch(admission(), {
      ...assetBindings(),
      JWT_SECRET: FIXTURE_SECRET,
    });
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ code, message });
  },
);
