import { decodeJwt, SignJWT } from "jose";
import { expect, test } from "vitest";
import { SessionService, issuer, audience } from "./index";

const secret = "local-fixture-secret-with-more-than-32-bytes";
const roomId = "9d6f7281-8ad3-4ecd-a2b5-8a01a73eab41";
const participantId = "183cac1d-78fe-4d42-9871-0ddb2332812c";
const principal = { roomId, participantId };
const time = 50_500;

test("signs with required claims, expires at the exact room deadline, and verifies scope", async () => {
  let now = time;
  const sessions = new SessionService(secret, () => now);
  const token = await sessions.issue(principal, 62_999);
  expect(await sessions.verify(token, roomId)).toEqual(principal);
  expect(await sessions.verify(token, participantId)).toBeNull();
  expect(
    await new SessionService(secret + "-other", () => now).verify(
      token,
      roomId,
    ),
  ).toBeNull();
  expect(decodeJwt(token).exp).toBe(62.999);
  now = 62_998;
  expect(await sessions.verify(token, roomId)).toEqual(principal);
  now = 62_999;
  expect(await sessions.verify(token, roomId)).toBeNull();
});

test("rejects missing claims, different issuer and different algorithm", async () => {
  const sessions = new SessionService(secret, () => time);
  const key = new TextEncoder().encode(secret);
  for (const [algorithm, iss, iat] of [
    ["HS256", issuer, undefined],
    ["HS256", "other", 50],
    ["HS384", issuer, 50],
    ["HS256", issuer, 51],
  ] as const) {
    const token = await new SignJWT({
      sub: participantId,
      roomId,
      iss,
      aud: audience,
      iat,
      exp: 100,
    })
      .setProtectedHeader({ alg: algorithm })
      .sign(key);
    expect(await sessions.verify(token, roomId)).toBeNull();
  }
  expect(() => new SessionService("short", () => time)).toThrow();
});
