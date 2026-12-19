import { workerDeployment } from "../../worker/core/config/deployment";
import { Room } from "../../worker/core/rooms";
import { SessionService } from "../../worker/core/auth";
import { roomTransport } from "../../worker/core/rooms/service";
import { Server } from "../../worker/core/server";
import { deleteR2Prefix } from "../../worker/services/r2-storage";
import { SfuRequestError } from "../../worker/services/realtime-sfu";
import { voiceFixture } from "../voice-fixture";
import type { WorkerBindings } from "../../worker/types";

export const NOW = 4_102_444_800_000;
export const FIXTURE_SECRET = "fixture-key-for-local-workerd-integration";

type SubscriptionFailure = "rejected" | "uncertain" | "unexpected" | null;

export class TestRoom extends Room {
  private readonly fixture: {
    now: number;
    failCleanup: boolean;
    failVoiceCleanup: boolean;
    subscriptionFailure: SubscriptionFailure;
    deferredAllocation?: Promise<void>;
    discoveredVoiceMids: string[] | null;
    closedMids: string[];
    closedHistory: string[];
  };

  constructor(context: DurableObjectState, env: WorkerBindings) {
    const fixture: TestRoom["fixture"] = {
      now: NOW,
      failCleanup: false,
      failVoiceCleanup: false,
      subscriptionFailure: null,
      discoveredVoiceMids: [],
      closedMids: [],
      closedHistory: [],
    };
    super(
      context,
      {
        ...env,
        JWT_SECRET: FIXTURE_SECRET,
        R2_ACCESS_KEY_ID: "fixture",
        R2_ACCOUNT_ID: "fixture",
        R2_SECRET_ACCESS_KEY: "fixture",
      },
      () => fixture.now,
      () => crypto.randomUUID(),
      (prefix) => {
        if (fixture.failCleanup)
          return Promise.reject({ code: "FIXTURE_R2_DELETION_FAILURE" });
        return deleteR2Prefix(env.MEDIA, prefix);
      },
      voiceFixture(
        async (_session, mids) => {
          fixture.closedMids = mids;
          fixture.closedHistory.push(...mids);
          if (fixture.failVoiceCleanup)
            throw { code: "FIXTURE_VOICE_CLOSURE_FAILURE" };
        },
        async () => {
          await fixture.deferredAllocation;
          if (fixture.subscriptionFailure === "unexpected")
            throw { detail: "private fixture" };
          if (fixture.subscriptionFailure === "rejected")
            throw new SfuRequestError(
              "Fixture subscription rejected.",
              undefined,
              "subscription-rejected",
            );
          if (fixture.subscriptionFailure === "uncertain")
            throw new SfuRequestError("Fixture subscription reply lost.");
        },
        async () => fixture.discoveredVoiceMids,
        async () => fixture.deferredAllocation,
      ),
    );
    this.fixture = fixture;
  }

  setTime(now: number): void {
    this.fixture.now = now;
  }

  denyVoiceCleanup(fail: boolean): void {
    this.fixture.failVoiceCleanup = fail;
  }

  deferAllocation(): () => void {
    let release!: () => void;
    this.fixture.deferredAllocation = new Promise<void>((resolve) => {
      release = resolve;
    });
    return release;
  }

  setVoiceSubscriptionFailure(failure: SubscriptionFailure): void {
    this.fixture.subscriptionFailure = failure;
  }

  setDiscoveredVoiceMids(mids: string[] | null): void {
    this.fixture.discoveredVoiceMids = mids;
  }

  allClosedVoiceMids(): string[] {
    return this.fixture.closedHistory;
  }

  closedVoiceMids(): string[] {
    return this.fixture.closedMids;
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
      mediaTtlSeconds: workerDeployment().settings.signedMediaUrlTtlSeconds,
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
