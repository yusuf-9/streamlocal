import { developmentBindings } from "./development-bindings.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import {
  backendCredentials,
  selectTarget,
  updateDevelopment,
  updateRealtime,
  normalizeSfuId,
} from "./terraform.mjs";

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

const values = {
  REALTIME_SFU_APP_ID: "sfu",
  REALTIME_SFU_APP_SECRET: "new-sfu",
  REALTIME_TURN_KEY_ID: "turn",
  REALTIME_TURN_KEY_SECRET: "new-turn",
};
test("rotate only the Realtime credentials and keep repeated sync stable", () => {
  const input = "# production\nJWT_SECRET=kept\nREALTIME_SFU_APP_ID=old\n";
  const result = updateRealtime(input, values);
  assert.equal(
    result,
    "# production\nJWT_SECRET=kept\nREALTIME_SFU_APP_ID=sfu\nREALTIME_SFU_APP_SECRET=new-sfu\nREALTIME_TURN_KEY_ID=turn\nREALTIME_TURN_KEY_SECRET=new-turn\n",
  );
  assert.equal(updateRealtime(result, values), result);
});
test("refuse partial, multiline and duplicate credentials", () => {
  for (const secret of [null, "", "bad\nname=value"]) {
    assert.throws(
      () => updateRealtime("", { ...values, REALTIME_TURN_KEY_SECRET: secret }),
      /Invalid/,
    );
  }
  assert.throws(
    () =>
      updateRealtime("REALTIME_SFU_APP_ID=a\nREALTIME_SFU_APP_ID=b", values),
    /Duplicate/,
  );
});

test("repair only a missing SFU lookup ID on the production resource", () => {
  const attributes = {
    uid: "a".repeat(32),
    app_id: null,
    name: "streamlocal-prod",
  };
  const state = {
    outputs: {
      realtime_credentials: { value: { REALTIME_SFU_APP_ID: attributes.uid } },
    },
    resources: [
      {
        mode: "managed",
        type: "cloudflare_calls_sfu_app",
        name: "voice",
        instances: [{ attributes }],
      },
    ],
  };
  assert.equal(normalizeSfuId({ resources: [] }), false);
  assert.equal(
    normalizeSfuId(
      { resources: [{ ...state.resources[0], instances: [] }] },
      "development",
    ),
    false,
  );
  assert.equal(normalizeSfuId(state), true);
  assert.equal(attributes.app_id, attributes.uid);
  assert.equal(normalizeSfuId(state), false);
  state.outputs.realtime_credentials.value.REALTIME_SFU_APP_ID = "b".repeat(32);
  assert.throws(() => normalizeSfuId(state), /mismatch/);
  state.outputs.realtime_credentials.value.REALTIME_SFU_APP_ID = attributes.uid;
  attributes.app_id = "b".repeat(32);
  assert.throws(() => normalizeSfuId(state), /mismatch/);
});

test("development sync keeps existing voice credentials and unrelated secrets", () => {
  const source =
    "JWT_SECRET=keep\nREALTIME_SFU_APP_ID=existing\nTURNSTILE_SECRET_KEY=old\n";
  const next = updateDevelopment(source, {
    turnstile_secret: { value: "new" },
  });
  assert.equal(next, source.replace("=old", "=new"));
  assert.throws(() => updateDevelopment(source, {}), /Invalid TURNSTILE/);
});

test("development updates only public development bindings, preserving comments", () => {
  const d1 = '"d1_databases":[{"binding":"CLIENT_ERRORS","database_id":"old"}]';
  const source =
    "{ // keep\n" +
    d1 +
    ',"env":{"development":{' +
    d1 +
    ',"vars":{"APP_SETTINGS":{"TURNSTILE_SITE_KEY":"old"}}},"production":{' +
    d1 +
    "}}}";
  const next = developmentBindings(source, "new-id", "new-key");
  assert.equal(next.match(/new-id/g).length, 2);
  assert.ok(next.includes("// keep"));
  assert.ok(next.includes('"production":{' + d1 + "}"));
  assert.ok(next.includes('"TURNSTILE_SITE_KEY":"new-key"'));
  assert.throws(() => developmentBindings(source, "", "new-key"));
});

test("backend keys and variable selections stay paired", () => {
  for (const environment of ["development", "production"]) {
    const target = selectTarget([environment, "apply"]);
    assert.ok(
      target.init.includes(
        "-backend-config=key=" + environment + "/terraform.tfstate",
      ),
    );
    assert.deepEqual(target.commandArgs, [
      "apply",
      "-var=environment=" + environment,
    ]);
  }
  assert.deepEqual(
    selectTarget(["plan"]),
    selectTarget(["production", "plan"]),
  );
});
