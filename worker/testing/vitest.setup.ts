import { webcrypto } from "node:crypto";

// Workers and jose use the Web Crypto API. Make Node's implementation
// available in Vitest environments where it is not installed globally.
Object.defineProperty(globalThis, "crypto", {
  configurable: true,
  value: webcrypto,
});
