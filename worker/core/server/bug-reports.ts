import { compiledAppVersion } from "../../../src/shared/config/build-settings";
import { bugReportSchema } from "../../../src/shared/contracts/bug-reports";
import { readBoundedJson } from "./admission";
import { requestCountry } from "./diagnostics";
import { errorResponse, unavailable } from "./errors";
import { isSameOriginRequest } from "./origin";

/**
 * A report can precede admission. Treat both UUIDs referencing other records
 * as untrusted context and never disclose whether those records exist.
 * A retry after a lost response must preserve the original receipt time.
 */
export async function storeBugReport(
  request: Request,
  db: D1Database | undefined,
  clock: () => number,
): Promise<Response> {
  if (request.method !== "POST") return errorResponse("INVALID_INPUT", 405);
  if (!isSameOriginRequest(request)) return errorResponse("FORBIDDEN");
  if (
    request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() !==
    "application/json"
  )
    return errorResponse("INVALID_INPUT", 415);
  const [report, status] = await readBoundedJson(
    request,
    12 * 1024,
    bugReportSchema,
    "Bug report",
  );
  if (!report) return errorResponse("INVALID_INPUT", status);
  if (!db) return unavailable("bugReport");
  await db
    .prepare(
      `INSERT INTO bug_reports
      (id, received_at, description, error_id, room_id, country, browser, platform, release)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
    )
    .bind(
      report.id,
      new Date(clock()).toISOString(),
      report.description,
      report.errorId ?? null,
      report.roomId ?? null,
      requestCountry(request),
      report.browser,
      report.platform,
      compiledAppVersion(),
    )
    .run();
  return new Response(null, {
    status: 204,
    headers: { "Cache-Control": "no-store" },
  });
}

/**
 * Delete reports at the same UTC boundary as automatic diagnostics.
 */
export async function purgeBugReports(
  db: D1Database,
  now: number,
): Promise<void> {
  await db
    .prepare("DELETE FROM bug_reports WHERE received_at <= ?")
    .bind(new Date(now - 30 * 86400000).toISOString())
    .run();
}
