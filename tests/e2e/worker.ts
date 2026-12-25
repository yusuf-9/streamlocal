import { createWorker } from "../../worker/factory";
import { Room as ApplicationRoom } from "../../worker/core/rooms";
import type { WorkerBindings } from "../../worker/types";

import { voiceFixture } from "../voice-fixture";

export class Room extends ApplicationRoom {
  constructor(state: DurableObjectState, env: WorkerBindings) {
    super(
      state,
      {
        ...env,
        JWT_SECRET: "browser-fixture-only-local-signing-key",
        R2_ACCESS_KEY_ID: "fixture",
        R2_ACCOUNT_ID: "fixture",
        R2_SECRET_ACCESS_KEY: "fixture",
      },
      { providers: voiceFixture() },
    );
  }
}

const worker = createWorker({
  signMedia: async (key) => "http://127.0.0.1:4174/" + key,
  turnstile: { verify: async (token) => token === "local-browser-challenge" },
});

export default {
  fetch(
    request: Request,
    env: WorkerBindings,
    context: ExecutionContext,
  ): Promise<Response> {
    return worker.fetch(
      request,
      {
        ...env,
        JWT_SECRET: "browser-fixture-only-local-signing-key",
      },
      context,
    );
  },
};
