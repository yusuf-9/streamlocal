import Config from "../core/config";
import { signedR2Url } from "./r2-signer";

/**
 * Signs object-scoped R2 URLs for private media.
 *
 * Callers derive keys from authorized room state and keep signed URLs out of
 * persistence and logs.
 */
export class R2PrivateStorage {
  constructor(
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
}

/**
 * Deletes all objects under an authorized room prefix. Batch deletion keeps
 * each binding request bounded, and repeated deletion after a failure is safe.
 */
export async function deleteR2Prefix(
  bucket: R2Bucket,
  prefix: string,
): Promise<void> {
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix, cursor });
    if (page.objects.length > 0)
      await bucket.delete(page.objects.map(({ key }) => key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
}
