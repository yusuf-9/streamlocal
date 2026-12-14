/**
 * Chat text helpers shared by the browser, the Worker and their tests.
 *
 * These rules are deliberately limited to validation. Chat bodies are stored
 * and rendered exactly as submitted so that Unicode, whitespace and multiline
 * formatting survive the round trip.
 */

const LONE_SURROGATE = /[\uD800-\uDFFF]/u;

/**
 * Counts user-perceived characters in code points rather than UTF-16 units.
 * The configured chat limit therefore counts an emoji as one character.
 */
export function countCodePoints(value: string): number {
  return Array.from(value).length;
}

/**
 * Rejects strings containing unpaired UTF-16 surrogates. Such strings cannot
 * be represented as valid UTF-8 and would be corrupted by persistence.
 */
export function isWellFormedText(value: string): boolean {
  return !LONE_SURROGATE.test(value);
}

/**
 * Treats an empty or whitespace-only body as empty without trimming the
 * submitted value. Surrounding whitespace is preserved for accepted messages.
 */
export function hasChatContent(value: string): boolean {
  return value.trim().length > 0;
}

/**
 * Applies the semantic chat body rules that do not depend on a particular
 * transport. The caller supplies the deployment-configured maximum length.
 */
export function isChatBodyValid(body: string, maxLength: number): boolean {
  return (
    maxLength > 0 &&
    isWellFormedText(body) &&
    hasChatContent(body) &&
    countCodePoints(body) <= maxLength
  );
}
