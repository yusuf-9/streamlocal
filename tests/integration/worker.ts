import { Room } from "../../worker/core/rooms";
import { SessionService } from "../../worker/core/auth";
import { roomTransport } from "../../worker/core/rooms/service";
import { Server } from "../../worker/core/server";
import { deleteR2Prefix } from "../../worker/services/r2-storage";
import type { WorkerBindings } from "../../worker/types";

export const NOW = 4_102_444_800_000;
export const FIXTURE_SECRET = "fixture-key-for-local-workerd-integration";

export class TestRoom extends Room {
  private readonly fixture: { now: number; failCleanup: boolean };

  constructor(context: DurableObjectState, env: WorkerBindings) {
    const fixture = { now: NOW, failCleanup: false };
    super(
      context,
      env,
      () => fixture.now,
      () => crypto.randomUUID(),
      (prefix) => {
        if (fixture.failCleanup)
          return Promise.reject({ code: "FIXTURE_R2_DELETION_FAILURE" });
        return deleteR2Prefix(env.MEDIA, prefix);
      },
    );
    this.fixture = fixture;
  }

  setTime(now: number): void {
    this.fixture.now = now;
  }

  denyCleanup(): void {
    this.fixture.failCleanup = true;
  }
}

export default {
  fetch(request: Request, env: WorkerBindings): Promise<Response> {
    let verified = false;
    return new Server({
      assets: { fetch: async () => new Response("shell") },
      sessions: new SessionService(FIXTURE_SECRET, () => NOW),
      rooms: roomTransport(env.ROOMS),
      signMedia: async (key, ttl) => `https://media.invalid/${key}?ttl=${ttl}`,
      mediaTtlSeconds: 90,
      clock: () => NOW,
      randomId: () => crypto.randomUUID(),
      turnstile: {
        verify: async (token) => {
          if (verified)
            throw new Error("The admission challenge was verified twice.");
          verified = true;
          return token === "fixture";
        },
      },
    }).fetch(request);
  },
};
