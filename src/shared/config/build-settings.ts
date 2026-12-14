import type { PublicSettings } from "./settings";

declare const __STREAMLOCAL_PUBLIC_CONFIG__: PublicSettings;

export function compiledPublicSettings(): PublicSettings | undefined {
  return typeof __STREAMLOCAL_PUBLIC_CONFIG__ === "undefined"
    ? undefined
    : __STREAMLOCAL_PUBLIC_CONFIG__;
}

declare const __STREAMLOCAL_DEV__: boolean;

export function developmentAssetFallback(): boolean {
  return typeof __STREAMLOCAL_DEV__ !== "undefined" && __STREAMLOCAL_DEV__;
}
