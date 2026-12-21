/**
 * Uses decimal units for both file sizes and measured transfer speeds.
 */
export function fileSize(bytes: number) {
  if (bytes < 1000) return bytes + " B";
  if (bytes < 1e6) return (bytes / 1000).toFixed(1) + " KB";
  if (bytes < 1e9) return (bytes / 1e6).toFixed(1) + " MB";
  return (bytes / 1e9).toFixed(2) + " GB";
}

/**
 * Describes the server's start rule using the configured threshold.
 */
export function startHint(threshold: number, duration?: number) {
  if (duration && duration <= threshold)
    return "Playback starts for everyone when this short video finishes uploading.";
  return threshold === 60
    ? "Playback starts for everyone once the first minute is uploaded."
    : "Playback starts for everyone after " +
        threshold +
        " seconds of video have uploaded.";
}
