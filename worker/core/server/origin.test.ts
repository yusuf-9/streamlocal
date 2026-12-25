import { expect, test } from "vitest";
import { isSameOriginRequest } from "./origin";

const url = "https://streamlocal.example/api/bug-reports";

function request(headers: Record<string, string>) {
  return new Request(url, { method: "POST", headers });
}

test("accepts matching origins and null same-origin browser origins", () => {
  expect(
    isSameOriginRequest(
      request({
        Origin: "https://streamlocal.example",
        "Sec-Fetch-Site": "same-origin",
      }),
    ),
  ).toBe(true);
  expect(
    isSameOriginRequest(
      request({ Origin: "null", "Sec-Fetch-Site": "same-origin" }),
    ),
  ).toBe(true);
  expect(
    isSameOriginRequest(request({ Origin: "https://streamlocal.example" })),
  ).toBe(true);
});

test("rejects missing, cross-origin and unconfirmed null origins", () => {
  expect(isSameOriginRequest(request({}))).toBe(false);
  expect(
    isSameOriginRequest(request({ Origin: "https://other.example" })),
  ).toBe(false);
  expect(isSameOriginRequest(request({ Origin: "null" }))).toBe(false);
  expect(
    isSameOriginRequest(
      request({ Origin: "null", "Sec-Fetch-Site": "cross-site" }),
    ),
  ).toBe(false);
});
