import { recordMetric } from "../../services/metrics";
import { CleanupRepository } from "./cleanup-repository";
import { CleanupProviders } from "./cleanup-providers";
import { UploadRepository } from "./upload-repository";
import { signUploadWindow } from "../../services/upload-signer";
import { Playback } from "./playback";
import { RoomUpload } from "./upload";
import { workerDeployment } from "../config/deployment";
import { deleteR2Prefix } from "../../services/r2-storage";
import type { WorkerBindings } from "../../types";
import { RoomRepository } from "./repository";
import { RoomLifecycle } from "./lifecycle";
import { RoomCleanup } from "./cleanup";
import { RoomVoice, type VoiceProviders } from "./voice";
import { VoiceRepository } from "./voice-repository";
import Config, { type R2SignerConfig } from "../config";
import { CloudflareRealtimeSfu } from "../../services/realtime-sfu";
import { CloudflareTurnCredentials } from "../../services/turn";

import { RoomSnapshots } from "./snapshots";
import { RoomCommands } from "./commands";
import { RoomChat } from "./chat";
import { RoomMembership } from "./membership";
import { RoomSockets } from "./sockets";
import { RoomAuthorization } from "./authorization";

export interface RoomOptions {
  clock?: () => number;
  randomId?: () => string;
  deletePrefix?: (prefix: string) => Promise<void>;
  providers?: VoiceProviders;
}

/**
 * Constructs one room's services without initializing storage or reading
 * provider credentials. Each wake rebuilds the graph around the same SQLite
 * database and hibernating connections.
 */
export function createRoomServices(
  context: DurableObjectState,
  env: Pick<WorkerBindings, "MEDIA" | "JWT_SECRET"> &
    Partial<Pick<WorkerBindings, "CLIENT_ERRORS">> &
    Record<string, unknown>,
  {
    clock = Date.now,
    randomId = () => crypto.randomUUID(),
    deletePrefix = (prefix) => deleteR2Prefix(env.MEDIA, prefix),
    providers = {
      sfu: () => new CloudflareRealtimeSfu(new Config(env)),
      turn: () => new CloudflareTurnCredentials(new Config(env)),
    },
  }: RoomOptions = {},
) {
  const { settings } = workerDeployment();
  const graceMs = settings.reconnectGraceSeconds * 1000;
  const lifetimeMs = settings.roomTtlSeconds * 1000;
  const repository = new RoomRepository(context.storage);
  const authorization = new RoomAuthorization(graceMs);
  const voiceRepository = new VoiceRepository(context.storage);
  let signing: R2SignerConfig | undefined;
  const signerConfig = () => (signing ??= new Config(env).getR2SignerConfig());
  const tasks = new CleanupRepository(context.storage.sql, randomId);
  const upload = new RoomUpload(
    new UploadRepository(context.storage.sql, repository),
    repository,
    tasks,
    settings,
    randomId,
    signerConfig,
  );
  const playback = new Playback(repository, upload);
  const voice = new RoomVoice(
    repository,
    voiceRepository,
    tasks,
    providers,
    settings.turnTtlSeconds,
    clock,
    randomId,
  );
  const sockets = new RoomSockets(context);
  const cleanup = new RoomCleanup(
    repository,
    tasks,
    new CleanupProviders(deletePrefix, () => providers.sfu()),
    clock,
    (now) => {
      for (const session of voiceRepository.snapshot())
        voice.retire(session.participantId, now);
    },
    () => voice.hasPendingOperations(),
  );
  const membership = new RoomMembership(
    repository,
    settings.maxParticipants,
    graceMs,
    upload,
    voice,
    playback,
  );
  const snapshots = new RoomSnapshots(
    repository,
    upload,
    playback,
    voiceRepository,
  );
  const chat = new RoomChat(repository, settings.chatMaxLength, randomId);
  const lifecycle = new RoomLifecycle(
    context,
    repository,
    membership,
    sockets,
    cleanup,
  );
  const commands = new RoomCommands({
    clock,
    recordPlaybackStart: (now) =>
      recordMetric(context, env.CLIENT_ERRORS, "playback.started", now),
    signUpload: (plan) => signUploadWindow(plan, signerConfig()),
    chat,
    repository,
    authorization,
    membership,
    playback,
    upload,
    sockets,
    lifecycle,
    voice,
  });
  return {
    clock,
    lifetimeMs,
    repository,
    authorization,
    membership,
    snapshots,
    commands,
    sockets,
    lifecycle,
  };
}
