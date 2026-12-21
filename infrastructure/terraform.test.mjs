import assert from "node:assert/strict";
import test from "node:test";
import { backendCredentials } from "./terraform.mjs";

test("uses the verified token ID and the R2 signing secret", () => {
  assert.deepEqual(
    backendCredentials("abc", { status: "active", id: "a".repeat(32) }),
    {
      AWS_ACCESS_KEY_ID: "a".repeat(32),
      AWS_SECRET_ACCESS_KEY:
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    },
  );
});

test("rejects inactive or malformed identities before running Terraform", () => {
  for (const result of [
    undefined,
    { status: "active" },
    { status: "expired", id: "a".repeat(32) },
  ]) {
    assert.throws(
      () => backendCredentials("abc", result),
      /verification failed/,
    );
  }
});
