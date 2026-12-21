import { URL } from "node:url";
import { parseEnv } from "node:util";
import { readFileSync } from "node:fs";
import { updateBindings } from "./wrangler-bindings.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import {
  backendCredentials,
  updateApplicationEnv,
  selectTarget,
  applicationSettings,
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
  const source = updateApplicationEnv("", current);
  const external = { ...current, voice: undefined, turnstileSecret: "new" };
  assert.equal(
    updateApplicationEnv(source, external),
    source.replace("=widget", "=new"),
  );
  assert.throws(
    () => updateApplicationEnv(source, { ...external, turnstileSecret: null }),
    /Invalid TURNSTILE/,
  );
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
  const next = updateBindings(source, "development", "new-id", "new-key");
  assert.equal(next.match(/new-id/g).length, 2);
  assert.ok(next.includes("// keep"));
  assert.ok(next.includes('"production":{' + d1 + "}"));
  assert.ok(next.includes('"TURNSTILE_SITE_KEY":"new-key"'));
  assert.throws(() => updateBindings(source, "development", "", "new-key"));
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

const account = "1".repeat(32);
const media = {
  R2_ACCESS_KEY_ID: "2".repeat(32),
  R2_SECRET_ACCESS_KEY: "3".repeat(64),
};
const current = {
  accountId: account,
  turnstileSecret: "widget",
  voice: values,
  media,
};

test("first sync writes the complete Worker template and does not rotate JWT on repeat", () => {
  const next = updateApplicationEnv("# keep\r\nJWT_SECRET=\r\n", current);
  const result = parseEnv(next);
  assert.deepEqual(
    Object.keys(result).sort(),
    Object.keys(
      parseEnv(
        readFileSync(new URL("../.dev.vars.example", import.meta.url), "utf8"),
      ),
    ).sort(),
  );
  assert.match(result.JWT_SECRET, /^[a-f0-9]{64}$/);
  assert.equal(result.R2_ACCOUNT_ID, account);
  assert.equal(result.REALTIME_SFU_APP_SECRET, values.REALTIME_SFU_APP_SECRET);
  assert.equal(result.TURNSTILE_SECRET_KEY, "widget");
  assert.equal(result.R2_SECRET_ACCESS_KEY, media.R2_SECRET_ACCESS_KEY);
  assert.ok(next.startsWith("# keep\r\n"));
  assert.equal(updateApplicationEnv(next, current), next);
});

test("preserves external media keys and rejects partial credentials or a different account", () => {
  const source = updateApplicationEnv("", current);
  const external = { ...current, media: undefined };
  assert.equal(updateApplicationEnv(source, external), source);
  assert.throws(() => updateApplicationEnv("", external), /R2_ACCESS_KEY_ID/);
  assert.throws(
    () => updateApplicationEnv(source, { ...current, media: {} }),
    /R2_ACCESS_KEY_ID/,
  );
  assert.throws(
    () =>
      updateApplicationEnv(source, { ...external, accountId: "4".repeat(32) }),
    /account/i,
  );
  assert.throws(
    () => updateApplicationEnv(source + "JWT_SECRET=duplicate\n", current),
    /Duplicate JWT_SECRET/,
  );
});

test("a production sync keeps both local bindings and checks the state identity", () => {
  const config = readFileSync(
    new URL("../wrangler.jsonc", import.meta.url),
    "utf8",
  );
  const next = updateBindings(config, "production", "prod-id", "prod-site");
  assert.equal(
    next.split('"production": {')[0],
    config.split('"production": {')[0],
  );
  assert.ok(next.includes('"prod-id"') && next.includes('"prod-site"'));
  const resource = (type, name, fields) => ({
    mode: "managed",
    type,
    name,
    instances: [{ attributes: { account_id: account, ...fields } }],
  });
  const state = {
    resources: [
      resource("cloudflare_d1_database", "errors", {
        name: "streamlocal-errors-production",
        uuid: "prod-id",
      }),
      resource("cloudflare_r2_bucket", "media", { name: "streamlocal-prod" }),
      resource("cloudflare_turnstile_widget", "app", {
        name: "streamlocal-prod",
        secret: "widget",
        sitekey: "prod-site",
      }),
    ],
    outputs: {
      client_errors_database_id: { value: "prod-id" },
      turnstile_site_key: { value: "prod-site" },
      realtime_credentials: { value: values },
    },
  };
  assert.equal(
    applicationSettings(state, "production").turnstileSecret,
    "widget",
  );
  assert.throws(() => applicationSettings(state, "development"), /Wrong/);
  delete state.outputs.realtime_credentials;
  assert.throws(() => applicationSettings(state, "production"), /Realtime/);
});

test("blank template values get filled and invalid managed secrets are rejected without exposing them", () => {
  const source = readFileSync(
    new URL("../.dev.vars.example", import.meta.url),
    "utf8",
  );
  const updated = updateApplicationEnv(source, current);
  assert.equal(parseEnv(updated).TURNSTILE_SECRET_KEY, "widget");
  assert.match(parseEnv(updated).JWT_SECRET, /^[a-f0-9]{64}$/);
  assert.throws(
    () =>
      updateApplicationEnv(updated, {
        ...current,
        media: { ...media, R2_SECRET_ACCESS_KEY: "malformed\nvalue" },
      }),
    { message: "Invalid R2_SECRET_ACCESS_KEY" },
  );
});
