import { expect, test } from "vitest";
import { requestCountry } from "./diagnostics";

test("uses only a coarse country from edge metadata", () => {
  const request = new Request("https://example.test/", {
    headers: { "CF-IPCountry": "US" },
  });
  expect(requestCountry(request)).toBeNull();
  for (const country of ["XX", "T1", "IN", "New Delhi", null]) {
    Object.defineProperty(request, "cf", {
      configurable: true,
      value: { country },
    });
    expect(requestCountry(request)).toBe(country === "IN" ? country : null);
  }
});
