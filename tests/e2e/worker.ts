import { SessionService } from "../../worker/core/auth";
import { Room as ApplicationRoom } from "../../worker/core/rooms";
import { roomTransport } from "../../worker/core/rooms/service";
import { Server } from "../../worker/core/server";
import type { WorkerBindings } from "../../worker/types";

import { voiceFixture } from "../voice-fixture";

export class Room extends ApplicationRoom {
  constructor(state: DurableObjectState, env: WorkerBindings) {
    super(
      state,
      {
        ...env,
        JWT_SECRET: "browser-fixture-only-local-signing-key",
        R2_BUCKET_NAME: "fixture",
        R2_ACCESS_KEY_ID: "fixture",
        R2_ACCOUNT_ID: "fixture",
        R2_SECRET_ACCESS_KEY: "fixture",
      },
      undefined,
      undefined,
      undefined,
      voiceFixture(),
    );
  }
}

export default {
  fetch(request: Request, env: WorkerBindings): Promise<Response> {
    return new Server({
      assets: env.ASSETS,
      sessions: new SessionService(
        "browser-fixture-only-local-signing-key",
        Date.now,
      ),
      rooms: roomTransport(env.ROOMS),
      signMedia: () =>
        Promise.reject(new Error("Unexpected media signing in browser tests.")),
      mediaTtlSeconds: 90,
      clock: Date.now,
      randomId: () => crypto.randomUUID(),
      turnstile: {
        verify: async (token) => token === "local-browser-challenge",
      },
    }).fetch(request);
  },
};
