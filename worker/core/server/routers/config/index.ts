import type Config from "../../../config";
import CustomError from "../../../../utility-types/error";
import { jsonResponse } from "../../../../utils";

export default class ConfigRouter {
  constructor(private readonly config: Config) {}

  public handle(request: Request, url: URL): Response | null {
    if (url.pathname !== "/api/config/public") return null;
    if (request.method !== "GET") {
      throw new CustomError(405, "METHOD_NOT_ALLOWED", "Method not allowed.");
    }

    return jsonResponse({
      version: 1,
      turnstileSiteKey: this.config.getTurnstileSiteKey() ?? null,
      maxParticipants: this.config.app.maxParticipants,
      maxUploadBytes: this.config.app.maxUploadBytes,
      roomTtlSeconds: this.config.app.roomTtlSeconds,
      chatMaxLength: this.config.app.chatMaxLength,
      uploadStartBufferSeconds: this.config.app.uploadStartBufferSeconds,
      uploadLowWatermarkSeconds: this.config.app.uploadLowWatermarkSeconds,
      uploadResumeBufferSeconds: this.config.app.uploadResumeBufferSeconds,
    });
  }
}
