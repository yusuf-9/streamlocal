export function parseFfmpegSegments(
  playlist: string,
): Array<{ name: string; durationSeconds: number }> {
  const entries: Array<{ name: string; durationSeconds: number }> = [];
  let durationSeconds = 0;
  for (const line of playlist.split("\n")) {
    if (line.startsWith("#EXTINF:")) {
      durationSeconds = Number.parseFloat(line.slice("#EXTINF:".length));
    } else if (line && !line.startsWith("#")) {
      entries.push({ name: line.trim(), durationSeconds });
    }
  }
  return entries;
}
