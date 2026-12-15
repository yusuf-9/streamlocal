import type { PublicSettings } from "./settings";

declare const __STREAMLOCAL_PUBLIC_CONFIG__: PublicSettings;

export function compiledPublicSettings(): PublicSettings | undefined {
  return typeof __STREAMLOCAL_PUBLIC_CONFIG__ === "undefined"
    ? undefined
    : __STREAMLOCAL_PUBLIC_CONFIG__;
}

declare const __STREAMLOCAL_VERSION__: string;

/**
 * Returns the package version compiled into this build.
 */
export function compiledAppVersion(): string {
  return typeof __STREAMLOCAL_VERSION__ === "undefined"
    ? "unknown"
    : __STREAMLOCAL_VERSION__;
}

declare const __STREAMLOCAL_DEV__: boolean;

export function developmentAssetFallback(): boolean {
  return typeof __STREAMLOCAL_DEV__ !== "undefined" && __STREAMLOCAL_DEV__;
}
