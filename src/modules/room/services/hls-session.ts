import { MEDIA_PATH_PATTERN } from "@/shared/contracts/paths";

export function isWorkerMediaRequest(url: string, origin: string): boolean {
  try {
    const target = new URL(url, origin);
    return (
      target.origin === origin &&
      !target.username &&
      !target.password &&
      MEDIA_PATH_PATTERN.test(target.pathname)
    );
  } catch {
    return false;
  }
}

/**
 * Builds the HLS.js header callback for the canonical same-origin media route.
 * The browser handles the redirect and strips Authorization on an origin change.
 */
export function createMediaHeaderSetup(
  origin: string,
  readToken: () => string | null,
) {
  return (xhr: Pick<XMLHttpRequest, "setRequestHeader">, url: string): void => {
    if (!isWorkerMediaRequest(url, origin)) return;
    const token = readToken();
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
  };
}

interface CaptionDependencies {
  readonly fetcher: typeof fetch;
  readonly objectUrls: Pick<typeof URL, "createObjectURL" | "revokeObjectURL">;
  readonly origin: string;
}

/**
 * Retrieves authorized captions and creates a local text-track URL.
 * The caller owns the returned URL and releases it when the track is removed.
 */
export async function fetchCaptions(
  path: string,
  token: string,
  deps: CaptionDependencies,
  signal?: AbortSignal,
): Promise<{ url: string; dispose: () => void } | null> {
  if (!isWorkerMediaRequest(path, deps.origin)) return null;
  try {
    const response = await deps.fetcher(new URL(path, deps.origin), {
      headers: { Authorization: `Bearer ${token}` },
      credentials: "omit",
      cache: "no-store",
      redirect: "follow",
      signal,
    });
    if (!response.ok) return null;
    const text = await response.text();
    if (signal?.aborted) return null;
    const url = deps.objectUrls.createObjectURL(
      new Blob([text], { type: "text/vtt" }),
    );
    return { url, dispose: () => deps.objectUrls.revokeObjectURL(url) };
  } catch {
    return null;
  }
}
