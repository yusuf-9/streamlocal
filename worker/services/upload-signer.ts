import { SIGNING_WINDOW, type Grants } from "../../src/shared/contracts/upload";
import { objectKey } from "../../src/shared/media/names";
import type { R2SignerConfig } from "../core/config";
import type { SigningPlan } from "../core/rooms/upload";
import { signedR2Url } from "./r2-signer";

/**
 * Limit grant fanout per request. Media keys always come from the validated
 * canonical manifest and server-generated room and video identifiers.
 */
export async function signUploadWindow(
  { roomId, manifest, ttl, now }: SigningPlan,
  signer: R2SignerConfig,
): Promise<Grants> {
  const names: string[] = [manifest.playlist];
  if (!manifest.playlistOnly)
    names.push(
      ...manifest.segments
        .slice(manifest.offset, manifest.offset + SIGNING_WINDOW)
        .map((segment) => segment.name),
    );
  if (!manifest.playlistOnly && manifest.offset === 0)
    names.push(
      manifest.init,
      ...(manifest.subtitle ? [manifest.subtitle] : []),
    );

  const urls: Record<string, string> = {};
  await Promise.all(
    names.map(async (name) => {
      urls[name] = await signedR2Url({
        ...signer,
        key: objectKey(roomId, manifest.videoId, name),
        method: "PUT",
        expiresSeconds: ttl,
        now: new Date(now),
      });
    }),
  );
  return {
    videoId: manifest.videoId,
    urls,
    expiresAt: Math.floor(now / 1000) * 1000 + ttl * 1000,
  };
}
