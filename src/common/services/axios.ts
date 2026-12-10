import axios, { isAxiosError, type AxiosInstance } from "axios";
import { apiErrorSchema } from "@/shared/rest";
import ApiRequestError from "@/common/models/api-error";

export type HttpHeaders = Record<string, string>;

/** HTTP port used by feature API modules, so adapters stay replaceable. */
export interface HttpClient {
  get<T>(url: string, headers?: HttpHeaders): Promise<T>;
  post<T>(url: string, body?: unknown, headers?: HttpHeaders): Promise<T>;
}

/** Axios adapter that validates the stable API error envelope. */
export default class AxiosService implements HttpClient {
  private readonly client: AxiosInstance;

  constructor(baseUrl = "/") {
    this.client = axios.create({ baseURL: baseUrl });
  }

  public async get<T>(url: string, headers?: HttpHeaders): Promise<T> {
    try {
      const response = await this.client.get<T>(url, { headers });
      return response.data;
    } catch (error) {
      throw this.toError(error);
    }
  }

  public async post<T>(
    url: string,
    body?: unknown,
    headers?: HttpHeaders,
  ): Promise<T> {
    try {
      const response = await this.client.post<T>(url, body, { headers });
      return response.data;
    } catch (error) {
      throw this.toError(error);
    }
  }

  private toError(error: unknown): Error {
    if (isAxiosError(error)) {
      const parsed = apiErrorSchema.safeParse(error.response?.data);
      if (parsed.success && parsed.data.error) {
        return new ApiRequestError(
          parsed.data.error.code,
          parsed.data.error.message,
        );
      }
      return new Error(error.message);
    }
    return error instanceof Error ? error : new Error("Something went wrong");
  }
}
