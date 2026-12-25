import {
  CREATE_AND_JOIN_PATH,
  INVITATION_PATH_PATTERN,
  JOIN_PATH_PATTERN,
  MEDIA_PATH_PATTERN,
  MEMBERSHIP_PATH_PATTERN,
  SOCKET_PATH_PATTERN,
} from "../../../src/shared/contracts/paths";

import { CLIENT_ERRORS_PATH } from "../../../src/shared/contracts/client-errors";
import { METRICS_PATH } from "../../../src/shared/contracts/metrics";
import { BUG_REPORTS_PATH } from "../../../src/shared/contracts/bug-reports";

export type ApiRoute =
  | { kind: "metrics" }
  | { kind: "bugReport" }
  | { kind: "clientError" }
  | { kind: "invitation"; roomId: string }
  | { kind: "socket"; roomId: string }
  | { kind: "membership"; roomId: string }
  | { kind: "media"; roomId: string; videoId: string; name: string }
  | { kind: "admission"; roomId?: string };

/**
 * Recognizes API paths before secret-dependent services are constructed.
 * Malformed identifiers still reach the edge for canonical validation errors.
 */
export function apiRoute(path: string): ApiRoute | null {
  if (path === METRICS_PATH) return { kind: "metrics" };
  if (path === BUG_REPORTS_PATH) return { kind: "bugReport" };
  if (path === CLIENT_ERRORS_PATH) return { kind: "clientError" };
  if (path === CREATE_AND_JOIN_PATH) return { kind: "admission" };
  const invitation = INVITATION_PATH_PATTERN.exec(path);
  if (invitation) return { kind: "invitation", roomId: invitation[1] };
  const join = JOIN_PATH_PATTERN.exec(path);
  if (join) return { kind: "admission", roomId: join[1] };
  const socket = SOCKET_PATH_PATTERN.exec(path);
  if (socket) return { kind: "socket", roomId: socket[1] };
  const membership = MEMBERSHIP_PATH_PATTERN.exec(path);
  if (membership) return { kind: "membership", roomId: membership[1] };
  const media = MEDIA_PATH_PATTERN.exec(path);
  if (media)
    return {
      kind: "media",
      roomId: media[1],
      videoId: media[2],
      name: media[3],
    };
  return null;
}
