export function formatBytes(sizeBytes?: number): string {
  if (!sizeBytes) return "Video size limit is configured";
  const gibibytes = sizeBytes / 1024 ** 3;
  return `Up to ${Number.isInteger(gibibytes) ? gibibytes : gibibytes.toFixed(1)} GiB per video`;
}

export function formatDuration(seconds?: number): string {
  if (!seconds) return "the configured duration";
  const hours = seconds / 3600;
  return `${hours} hour${hours === 1 ? "" : "s"}`;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Please try again.";
}

export function isLocalHost(): boolean {
  return ["localhost", "127.0.0.1"].includes(window.location.hostname);
}
