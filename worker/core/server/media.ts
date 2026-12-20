import { attempt } from "./errors";
import type { Principal } from "../rooms/authorization";
import type { ServerDependencies } from "./dependencies";

/**
 * Signs only a current room grant. Both access and signed lifetime can
 * expire while the signer or the second room lookup is outstanding.
 */
export async function prepareMediaRedirect(
  {
    rooms,
    clock,
    mediaTtlSeconds,
    signMedia,
  }: Pick<
    ServerDependencies,
    "rooms" | "clock" | "mediaTtlSeconds" | "signMedia"
  >,
  principal: Principal,
  videoId: string,
  name: string,
): Promise<string | null> {
  const grant = await rooms.authorizeMedia(principal, videoId, name);
  if (!grant) return null;
  const now = clock();
  const ttl = Math.min(
    mediaTtlSeconds,
    Math.floor((grant.expiresAt - now) / 1000),
  );
  if (ttl <= 0) return null;
  // R2 signs at whole-second precision. Use the earliest possible expiry.
  const expiresAt = (Math.floor(now / 1000) + ttl) * 1000;
  const destination = await attempt("mediaSigning", () =>
    signMedia(grant.key, ttl),
  );
  const current = await rooms.authorizeMedia(principal, videoId, name);
  if (
    !current ||
    current.key !== grant.key ||
    clock() >= Math.min(current.expiresAt, expiresAt)
  )
    return null;
  return destination;
}
