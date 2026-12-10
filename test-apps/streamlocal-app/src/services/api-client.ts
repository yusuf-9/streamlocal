import { ApiErrorSchema } from "../../shared/contracts";
import { AppError } from "../domain/app-error";

export class ApiClient {
  async request<T>(path: string, schema: { parse(data: unknown): T }, init?: RequestInit): Promise<T> {
    let response: Response;
    try {
      response = await fetch(path, { credentials: "same-origin", ...init });
    } catch (error) {
      throw new AppError("The server could not be reached. Check your connection and retry.", "NETWORK_ERROR", true, { cause: error });
    }
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const parsed = ApiErrorSchema.safeParse(payload);
      if (parsed.success) {
        throw new AppError(parsed.data.error.message, parsed.data.error.code, parsed.data.error.retryable);
      }
      throw new AppError("The request failed. Please try again.", `HTTP_${response.status}`, response.status >= 500);
    }
    try {
      return schema.parse(payload);
    } catch (error) {
      throw new AppError("The server returned an invalid response.", "INVALID_RESPONSE", false, { cause: error });
    }
  }

  json<T>(path: string, schema: { parse(data: unknown): T }, body: unknown, method = "POST"): Promise<T> {
    return this.request(path, schema, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }
}
