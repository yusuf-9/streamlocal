import {
  rawErrorSchema,
  type ClientError,
} from "@/shared/contracts/client-errors";
import type { FetchAdapter } from "./fetch";

type Operation = ClientError["operation"];
let active: ErrorReportingService | undefined;

/**
 * Inspect only known fields. Native errors have non-enumerable properties,
 * and provider objects may be cyclic, contain secrets or throw on access.
 */
function snapshot(error: unknown): ClientError["rawError"] {
  if (!error || typeof error !== "object") return {};
  const output: Record<string, unknown> = {};
  for (const [key, schema] of Object.entries(rawErrorSchema.shape)) {
    try {
      let value: unknown = Reflect.get(error, key);
      if (value === undefined) continue;
      const nested =
        key === "response"
          ? "code"
          : key === "frag"
            ? "sn"
            : key === "error"
              ? "name"
              : null;
      if (nested && value && typeof value === "object")
        value = { [nested]: Reflect.get(value, nested) };
      const field = schema.safeParse(value);
      if (field.success) output[key] = field.data;
    } catch {
      // Skip inaccessible fields. Other fields may still identify the failure.
      continue;
    }
  }
  return rawErrorSchema.parse(output);
}

/**
 * A report belongs to one occurrence. Return its reference immediately,
 * even when the independent best-effort upload fails.
 */
export class ErrorReportingService {
  constructor(
    private readonly http: Pick<FetchAdapter, "sendError">,
    private readonly agent: string,
    private readonly randomId: () => string = () => crypto.randomUUID(),
  ) {}
  /**
   * Project provider fields before passing the report to any transport.
   */
  report(operation: Operation, error?: unknown, httpStatus?: number): string {
    const id = this.randomId();
    const ua = this.agent;
    const browser = /Edg/.test(ua)
      ? "Edge"
      : /Chrome|CriOS/.test(ua)
        ? "Chrome"
        : /Firefox|FxiOS/.test(ua)
          ? "Firefox"
          : /Safari/.test(ua)
            ? "Safari"
            : "other";
    const platform = /iPhone|iPad|iPod/.test(ua)
      ? "iOS"
      : /Android/.test(ua)
        ? "Android"
        : "other";
    void this.http.sendError({
      id,
      operation,
      browser,
      platform,
      httpStatus,
      rawError: snapshot(error),
    });
    return id;
  }
}

/**
 * Install once at the browser entry. Static rendering has no reporter.
 */
export function installReporting(browser: Window, http: FetchAdapter) {
  const reporter = new ErrorReportingService(
    http,
    browser.navigator.userAgent,
    () => browser.crypto.randomUUID(),
  );
  active = reporter;
  const controller = new AbortController();
  const options = { signal: controller.signal };
  browser.addEventListener(
    "error",
    (event) => reportError("runtime", event.error),
    options,
  );
  browser.addEventListener(
    "unhandledrejection",
    (event) => reportError("rejection", event.reason),
    options,
  );
  return () => {
    controller.abort();
    if (active === reporter) active = undefined;
  };
}

/**
 * Keep diagnostic failures isolated from the original recovery path.
 */
export function reportError(
  operation: Operation,
  error?: unknown,
  httpStatus?: number,
) {
  try {
    return active?.report(operation, error, httpStatus);
  } catch {
    return undefined;
  }
}

/**
 * Attach the same support reference to existing feature feedback.
 */
export function withReference(message: string, id?: string) {
  return id ? message + " Error code: " + id : message;
}
