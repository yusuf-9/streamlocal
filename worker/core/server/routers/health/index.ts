import CustomError from "../../../../utility-types/error";
import { jsonResponse } from "../../../../utils";

export default class HealthRouter {
  constructor(private readonly environment: string) {}

  public handle(request: Request, url: URL): Response | null {
    if (url.pathname !== "/api/health") return null;
    if (request.method !== "GET") {
      throw new CustomError(405, "METHOD_NOT_ALLOWED", "Method not allowed.");
    }
    return jsonResponse({
      version: 1,
      ok: true,
      service: "streamlocal",
      environment: this.environment,
    });
  }
}
