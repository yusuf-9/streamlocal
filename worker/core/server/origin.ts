/**
 * Checks browser origin metadata before diagnostics parsing. Firefox and
 * Safari serialize Origin as "null" for same-origin fetches when the document
 * or request uses no-referrer. Accept that form only when the browser reports
 * a same-origin Sec-Fetch-Site request; reject cross-origin, cross-site and
 * unconfirmed requests.
 */
export function isSameOriginRequest(request: Request): boolean {
  const origin = request.headers.get("Origin");
  return (
    origin === new URL(request.url).origin ||
    (origin === "null" &&
      request.headers.get("Sec-Fetch-Site") === "same-origin")
  );
}
