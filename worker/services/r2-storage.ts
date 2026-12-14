import Config from "../core/config";
import { signedR2Url } from "./r2-signer";

/**
 * Signs object-scoped R2 URLs and deletes room resources through the Worker binding.
 *
 * Callers derive keys from authorized room state and keep signed URLs out of
 * persistence and logs.
 */
export class R2PrivateStorage {
  constructor(
    private readonly bucket: R2Bucket,
    private readonly config: Config,
    private readonly clock: () => number = () => Date.now(),
  ) {}

  public async signPut(
    key: string,
    contentType: string,
    expiresSeconds: number,
  ): Promise<string> {
    const signer = this.config.getR2SignerConfig();
    return signedR2Url({
      ...signer,
      method: "PUT",
      key,
      contentType,
      expiresSeconds,
      now: new Date(this.clock()),
    });
  }

  public async signGet(key: string, expiresSeconds: number): Promise<string> {
    const signer = this.config.getR2SignerConfig();
    return signedR2Url({
      ...signer,
      method: "GET",
      key,
      contentType: "",
      expiresSeconds,
      now: new Date(this.clock()),
    });
  }

  public async deletePrefix(prefix: string): Promise<void> {
    let cursor: string | undefined;
    do {
      const page = await this.bucket.list({ prefix, cursor });
      await Promise.all(
        page.objects.map((object) => this.bucket.delete(object.key)),
      );
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
  }
}
