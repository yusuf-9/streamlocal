import { Room } from "../../worker/core/rooms";
import { SessionService } from "../../worker/core/auth";
import { roomTransport } from "../../worker/core/rooms/service";
import { Server } from "../../worker/core/server";
import type { WorkerBindings } from "../../worker/types";

export const NOW = 1_000_000;
export const FIXTURE_SECRET = "fixture-key-for-local-workerd-integration";

export class TestRoom extends Room {
  constructor(context: DurableObjectState, env: WorkerBindings) {
    super(context, env, () => NOW);
  }
}

export default {
  fetch(request: Request, env: WorkerBindings): Promise<Response> {
    return new Server({
      assets: { fetch: async () => new Response("shell") },
      sessions: new SessionService(FIXTURE_SECRET, () => NOW),
      rooms: roomTransport(env.ROOMS),
      signMedia: async (key, ttl) => `https://media.invalid/${key}?ttl=${ttl}`,
      mediaTtlSeconds: 90,
      clock: () => NOW,
    }).fetch(request);
  },
};
