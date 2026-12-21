# Streamlocal infrastructure

Use Node.js 24, npm dependencies and Terraform 1.10 or newer in the 1.x series. Run commands from the project root. The helper initializes the backend on each invocation. Review every plan before confirming an apply.

| Environment | Preview                   | Provision                  | Private state key               |
| ----------- | ------------------------- | -------------------------- | ------------------------------- |
| Development | `npm run infra:plan:dev`  | `npm run infra:apply:dev`  | `development/terraform.tfstate` |
| Production  | `npm run infra:plan:prod` | `npm run infra:apply:prod` | `production/terraform.tfstate`  |

Use the helper for both environments. The unqualified `node infrastructure/terraform.mjs apply` still targets production. Separate backend caches and state keys prevent ordinary development runs from changing production resources. Both keys share an account-wide credential, so this is not an access control boundary.

## First setup per account

1. Create a private R2 bucket named `streamlocal-terraform-state` outside the stack. Leave public access disabled.
2. Store the Cloudflare user token in `.env.terraform` as `CLOUDFLARE_API_TOKEN` with file mode 600. An exported value takes precedence. Grant R2, D1, Turnstile and Realtime edit access. The helper derives [R2 backend credentials](https://developers.cloudflare.com/r2/api/tokens/) in memory. Never use the backend token as an application media credential.
3. Copy the two example files here without the `.example` suffix if missing. Set the same account ID in both and use the production Worker hostname for `hostname`. Development uses localhost automatically. Use a separate checkout for another account.
4. Review existing resources before applying. Keep credentials, state and plans private. State includes secrets, and named or JSON outputs can reveal them. Run one provisioning operation at a time.

## Local development

On this account, keep the existing development SFU and TURN credentials in `.dev.vars`. They remain outside Terraform. For a fresh account with no pair, set `manage_development_realtime = true` in `infrastructure/terraform.tfvars` before the first development apply. Leave it enabled for subsequent runs. The pinned provider cannot import an SFU app. Never enable this option just to adopt an existing pair.

1. Run `npm run infra:apply:dev`. With external voice resources, the first plan should create five resources. Expect D1, Turnstile, private R2, CORS and lifecycle rules. No production resources should change.
2. The helper writes the development Turnstile secret and any managed development voice credentials to `.dev.vars`. It updates the default and development D1 IDs and the development Turnstile site key in `wrangler.jsonc`. To repeat the sync without applying, run `node infrastructure/terraform.mjs development sync`.
3. Keep your existing development JWT secret and account ID. For a new setup, fill in the remaining fields from `.dev.vars.example`. Give the development application Object Read & Write credentials scoped to `streamlocal-test` using `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`. Keep media private. Signed media requests use the real bucket, even with local Worker bindings.
4. Initialize the local database for Vite and the separate remote development database. Authenticate Wrangler before the remote command.

```bash
npx wrangler d1 migrations apply CLIENT_ERRORS --env development --local
npx wrangler d1 migrations apply CLIENT_ERRORS --env development --remote
npm run dev
```

Use `http://localhost:5173` or `http://127.0.0.1:5173`. The development command does not deploy a Worker. Both environments expire media under `rooms/` after two days, assuming the default one-day room lifetime.

## Production

The production state key is unchanged. Terraform moves the existing SFU and TURN addresses to indexed instances when introducing optional development voice provisioning. Review the first production plan for moves without replacements.

A successful production apply updates only the four voice values in `.env.production`. Repeat this step with `node infrastructure/terraform.mjs sync-realtime`. Update the production D1 ID and Turnstile site key from the public outputs and follow the [deployment instructions](../README.md) for secrets, migrations and manual deployment. A local sync does not update a live Worker.

Cloudflare provider 5.30.0 returns an SFU `uid` without the `app_id` it requires for refresh. After creation the helper checks the output ID and fills the missing state field using a locked state push. If interrupted, retry synchronization for the same environment before planning again.
