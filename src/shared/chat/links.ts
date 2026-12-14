/**
 * Splits a plain-text chat body into text and safe external-link segments.
 *
 * Only absolute HTTP and HTTPS URLs become links. Everything else, including
 * other URL schemes and malformed candidates, remains literal text. The
 * original message text is never rewritten; the caller renders these segments
 * as text nodes and anchors.
 */

export type ChatTextSegment =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "link"; readonly href: string; readonly text: string };

const URL_CANDIDATE = /https?:\/\/[^\s<>]+/giu;
const TRAILING_PUNCTUATION = new Set([".", ",", "!", "?", ";", ":", "'", '"']);

const CLOSING_BRACKETS: Readonly<Record<string, string>> = {
  ")": "(",
  "]": "[",
  "}": "{",
};

function countCharacter(value: string, character: string): number {
  return value.split(character).length - 1;
}

/**
 * Removes sentence punctuation and unmatched closing brackets from a URL
 * candidate. Balanced brackets remain part of the URL, as in wiki links.
 */
function trimTrailingPunctuation(candidate: string): string {
  let end = candidate.length;
  while (end > 0) {
    const character = candidate[end - 1];
    if (TRAILING_PUNCTUATION.has(character)) {
      end -= 1;
      continue;
    }
    const opening = CLOSING_BRACKETS[character];
    if (
      opening !== undefined &&
      countCharacter(candidate.slice(0, end), character) >
        countCharacter(candidate.slice(0, end), opening)
    ) {
      end -= 1;
      continue;
    }
    break;
  }
  return candidate.slice(0, end);
}

/**
 * Returns a safe href for a candidate or null when it is not a usable HTTP(S)
 * URL. URL parsing also rejects empty hosts and unsupported schemes.
 */
function safeHref(candidate: string): string | null {
  try {
    const url = new URL(candidate);
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      url.hostname.length === 0
    )
      return null;
    return url.href;
  } catch {
    return null;
  }
}

/**
 * Tokenizes a chat body in one pass, preserving all text between recognised
 * links. An invalid candidate is emitted as ordinary text.
 */
export function splitChatText(body: string): ChatTextSegment[] {
  const segments: ChatTextSegment[] = [];
  let cursor = 0;
  for (const match of body.matchAll(URL_CANDIDATE)) {
    const start = match.index;
    const visible = trimTrailingPunctuation(match[0]);
    if (visible.length === 0) continue;
    const href = safeHref(visible);
    if (href === null) continue;
    if (start > cursor)
      segments.push({ type: "text", text: body.slice(cursor, start) });
    segments.push({ type: "link", href, text: visible });
    cursor = start + visible.length;
  }
  if (cursor < body.length)
    segments.push({ type: "text", text: body.slice(cursor) });
  return segments;
}
