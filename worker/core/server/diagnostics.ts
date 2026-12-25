/**
 * Use Cloudflare's coarse request metadata only. Missing location and
 * special provider codes for unknown countries or Tor have no country.
 */
export function requestCountry(request: Request): string | null {
  const country = request.cf?.country;
  return typeof country === "string" &&
    /^[A-Z]{2}$/.test(country) &&
    country !== "XX"
    ? country
    : null;
}
