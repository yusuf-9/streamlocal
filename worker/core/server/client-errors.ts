import { compiledAppVersion } from "../../../src/shared/config/build-settings";
import { requestCountry } from "./diagnostics";
import {
  clientErrorSchema,
  isActionableFailure,
} from "../../../src/shared/contracts/client-errors";
import { readBoundedJson } from "./admission";
import { errorResponse, unavailable } from "./errors";
import { isSameOriginRequest } from "./origin";

/**
 * Reports may precede admission. Origin checking protects browser callers,
 * but the entire report is still untrusted and conveys no identity.
 */
export async function storeClientError(
  request: Request,
  db: D1Database | undefined,
  clock: () => number,
) {
  if (request.method !== "POST") return errorResponse("INVALID_INPUT", 405);
  if (!isSameOriginRequest(request)) return errorResponse("FORBIDDEN");
  if (
    request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() !==
    "application/json"
  )
    return errorResponse("INVALID_INPUT", 415);
  const [event, status] = await readBoundedJson(
    request,
    4096,
    clientErrorSchema,
    "Client error",
  );
  if (!event) return errorResponse("INVALID_INPUT", status);
  if (!isActionableFailure(event.operation, event.rawError))
    return new Response(null, {
      status: 204,
      headers: { "Cache-Control": "no-store" },
    });
  if (!db) return unavailable("clientError");
  const { roomId, ...payload } = event;
  await db
    .prepare(
      "INSERT INTO client_errors(id,received_at,release,payload,room_id,country) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
    )
    .bind(
      event.id,
      new Date(clock()).toISOString(),
      compiledAppVersion(),
      JSON.stringify(payload),
      roomId ?? null,
      requestCountry(request),
    )
    .run();
  return new Response(null, {
    status: 204,
    headers: { "Cache-Control": "no-store" },
  });
}

/**
 * The hourly trigger uses the indexed server receipt time, never client time.
 */
export async function purgeErrors(db: D1Database, now: number) {
  await db
    .prepare("DELETE FROM client_errors WHERE received_at <= ?")
    .bind(new Date(now - 30 * 86400000).toISOString())
    .run();
}
