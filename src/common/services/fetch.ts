import {
  CLIENT_ERRORS_PATH,
  clientErrorSchema,
  type ClientError,
} from "@/shared/contracts/client-errors";
import { reportError } from "./error-reporting";
import { CREATE_AND_JOIN_PATH } from "@/shared/contracts/paths";

import type { z } from "zod";
import {
  httpErrorSchema,
  type ErrorCode,
  type Result,
} from "@/shared/contracts/http";

/**
 * Keep transport metadata scoped to the exact result across concurrent calls.
 */
export const failureReferences = new WeakMap<object, string>();

interface JsonOptions {
  readonly body?: unknown;
  readonly token?: string;
  readonly signal?: AbortSignal;
}

/**
 * Validates same-origin API responses and returns safe application errors.
 * Requests with Bearer credentials cannot follow redirects.
 */
export class FetchAdapter {
  constructor(
    private readonly fetcher: typeof fetch,
    private readonly origin: string,
  ) {}

  /**
   * Bypass json() so reporting can never report its own failures.
   */
  async sendError(event: ClientError): Promise<void> {
    try {
      await this.fetcher(new URL(CLIENT_ERRORS_PATH, this.origin), {
        method: "POST",
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
        cache: "no-store",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(5000),
        body: JSON.stringify(clientErrorSchema.parse(event)),
      });
    } catch {
      // Offline, timed out or rejected by the browser. Never retry diagnostics.
      return;
    }
  }

  async json<T>(
    path: string,
    schema: z.ZodType<T>,
    options: JsonOptions = {},
  ): Promise<Result<T, ErrorCode>> {
    if (!URL.canParse(path, this.origin)) return [null, "INVALID_INPUT"];
    const url = new URL(path, this.origin);
    if (
      url.origin !== this.origin ||
      url.username ||
      url.password ||
      !url.pathname.startsWith("/api/")
    )
      return [null, "INVALID_INPUT"];

    let status: number | undefined;
    const fail = (code: ErrorCode, error: unknown): Result<T, ErrorCode> => {
      const result: Result<T, ErrorCode> = [null, code];
      if (
        !options.signal?.aborted ||
        options.signal.reason?.name === "TimeoutError"
      ) {
        const operation =
          path === CREATE_AND_JOIN_PATH
            ? "create"
            : path.endsWith("/join")
              ? "join"
              : path.endsWith("/membership")
                ? "membership"
                : "api";
        const id = reportError(operation, error, status);
        if (id) failureReferences.set(result, id);
      }
      return result;
    };
    const headers = new Headers({ Accept: "application/json" });
    if (options.token) headers.set("Authorization", `Bearer ${options.token}`);
    if (options.body !== undefined)
      headers.set("Content-Type", "application/json");

    try {
      const response = await this.fetcher(url, {
        method: options.body === undefined ? "GET" : "POST",
        headers,
        body:
          options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: options.signal,
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
      });
      status = response.status;
      const data: unknown = await response.json();
      if (!response.ok) {
        const error = httpErrorSchema.safeParse(data);
        return fail(error.success ? error.data.code : "UNAVAILABLE", data);
      }
      const parsed = schema.safeParse(data);
      return parsed.success ? [parsed.data, null] : fail("UNAVAILABLE", {});
    } catch (error: unknown) {
      return fail("UNAVAILABLE", error);
    }
  }
}
