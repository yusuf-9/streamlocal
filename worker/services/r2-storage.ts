import Config, { type R2SignerConfig } from "../core/config";

export interface PrivateObjectStorage {
  signPut(
    key: string,
    contentType: string,
    expiresSeconds: number,
  ): Promise<string>;
  signGet(key: string, expiresSeconds: number): Promise<string>;
  deletePrefix(prefix: string): Promise<void>;
}

export class R2PrivateStorage implements PrivateObjectStorage {
  private readonly signer: R2SignerConfig;

  constructor(
    private readonly bucket: R2Bucket,
    config: Config,
  ) {
    this.signer = config.getR2SignerConfig();
  }

  public async signPut(
    _key: string,
    _contentType: string,
    _expiresSeconds: number,
  ): Promise<string> {
    void _key;
    void _contentType;
    void _expiresSeconds;
    void this.bucket;
    void this.signer;
    throw new Error("R2 signing adapter is wired in the video phase.");
  }

  public async signGet(_key: string, _expiresSeconds: number): Promise<string> {
    void _key;
    void _expiresSeconds;
    void this.bucket;
    void this.signer;
    throw new Error("R2 signing adapter is wired in the video phase.");
  }

  public async deletePrefix(_prefix: string): Promise<void> {
    void _prefix;
    void this.bucket;
    throw new Error("R2 prefix cleanup is wired in the video phase.");
  }
}
