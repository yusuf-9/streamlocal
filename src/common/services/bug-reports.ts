import {
  BUG_REPORTS_PATH,
  bugReportSchema,
  type BugDraft,
} from "@/shared/contracts/bug-reports";
import { diagnosticContext } from "./diagnostics";

type ReportOutcome = "saved" | "invalid" | "unconfirmed" | "unexpected";

/**
 * Use an independent submission path. A lost response is ambiguous, so the
 * caller keeps the draft and its UUID until the server confirms persistence.
 */
export async function submitBugReport(
  fetcher: typeof fetch,
  agent: string,
  draft: BugDraft,
): Promise<ReportOutcome> {
  const report = bugReportSchema.safeParse({
    ...draft,
    ...diagnosticContext(agent),
  });
  if (!report.success) return "invalid";
  try {
    const response = await fetcher(BUG_REPORTS_PATH, {
      method: "POST",
      credentials: "omit",
      mode: "same-origin",
      redirect: "error",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(report.data),
    });
    if (response.status === 204) return "saved";
    if (response.status === 400 || response.status === 413) return "invalid";
    if (
      response.status === 408 ||
      response.status === 429 ||
      response.status >= 500
    )
      return "unconfirmed";
    return "unexpected";
  } catch (cause: unknown) {
    return cause instanceof TypeError ||
      (cause instanceof DOMException &&
        (cause.name === "TimeoutError" || cause.name === "AbortError"))
      ? "unconfirmed"
      : "unexpected";
  }
}
