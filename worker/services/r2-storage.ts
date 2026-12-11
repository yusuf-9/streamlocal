import Config from "../core/config";
import { signedR2Url } from "./r2-signer";

export interface StoredObject {
  body: BodyInit;
  contentType: string;
}

/** Private bucket port. Callers pass server-built keys only. */
export interface PrivateObjectStorage {
  signPut(
    key: string,
    contentType: string,
    expiresSeconds: number,
  ): Promise<string>;
  signGet(key: string, expiresSeconds: number): Promise<string>;
  head(key: string): Promise<boolean>;
  put(key: string, body: string, contentType: string): Promise<void>;
  get(key: string): Promise<StoredObject | null>;
  deletePrefix(prefix: string): Promise<void>;
}

export class R2PrivateStorage implements PrivateObjectStorage {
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

  public async head(key: string): Promise<boolean> {
    const object = await this.bucket.head(key);
    return object !== null;
  }

  public async put(
    key: string,
    body: string,
    contentType: string,
  ): Promise<void> {
    await this.bucket.put(key, body, {
      httpMetadata: {
        contentType,
        cacheControl: "no-cache, no-store, must-revalidate",
      },
    });
  }

  public async get(key: string): Promise<StoredObject | null> {
    const object = await this.bucket.get(key);
    if (!object) return null;
    return {
      body: object.body,
      contentType:
        object.httpMetadata?.contentType ?? "application/octet-stream",
    };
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

/** Used when a test room has no bucket. Upload calls fail closed. */
export class UnavailableObjectStorage implements PrivateObjectStorage {
  public async signPut(): Promise<string> {
    throw new Error("R2 signing configuration is incomplete.");
  }

  public async signGet(): Promise<string> {
    throw new Error("R2 signing configuration is incomplete.");
  }

  public async head(): Promise<boolean> {
    return false;
  }

  public async put(): Promise<void> {
    throw new Error("R2 signing configuration is incomplete.");
  }

  public async get(): Promise<StoredObject | null> {
    return null;
  }

  public async deletePrefix(): Promise<void> {
    return undefined;
  }
}
