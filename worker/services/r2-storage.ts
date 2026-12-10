export interface PrivateObjectStorage {
  signPut(
    key: string,
    contentType: string,
    expiresSeconds: number,
  ): Promise<string>;
  signGet(key: string, expiresSeconds: number): Promise<string>;
  deletePrefix(prefix: string): Promise<void>;
}

export interface R2SignerConfig {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
}

export class R2PrivateStorage implements PrivateObjectStorage {
  private readonly signer: R2SignerConfig;
  constructor(
    private readonly bucket: R2Bucket,
    env: Env,
  ) {
    this.signer = readR2SignerConfig(env);
  }
  async signPut(
    _key: string,
    _contentType: string,
    _expiresSeconds: number,
  ): Promise<string> {
    void this.bucket;
    void this.signer;
    throw new Error("R2 signing adapter is wired in the video phase.");
  }
  async signGet(_key: string, _expiresSeconds: number): Promise<string> {
    void this.bucket;
    void this.signer;
    throw new Error("R2 signing adapter is wired in the video phase.");
  }
  async deletePrefix(_prefix: string): Promise<void> {
    void this.bucket;
    throw new Error("R2 prefix cleanup is wired in the video phase.");
  }
}
import { readR2SignerConfig } from "../config";
import type { Env } from "../types";
