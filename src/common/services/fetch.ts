import type { z } from "zod";
import {
  httpErrorSchema,
  type ErrorCode,
  type Result,
} from "@/shared/contracts/http";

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
      const data: unknown = await response.json();
      if (!response.ok) {
        const error = httpErrorSchema.safeParse(data);
        return [null, error.success ? error.data.code : "UNAVAILABLE"];
      }
      const parsed = schema.safeParse(data);
      return parsed.success ? [parsed.data, null] : [null, "UNAVAILABLE"];
    } catch {
      return [null, "UNAVAILABLE"];
    }
  }
}
