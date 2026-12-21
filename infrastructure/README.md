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

## Credential options

For an existing account, leave both options off to keep externally issued media credentials and the existing development voice pair. Production voice is always managed. For a fresh account, the following optional settings in `infrastructure/terraform.tfvars` let Terraform provision both pairs.

```hcl
manage_development_realtime      = true
managed_media_token_environments = ["development", "production"]
```

- **Voice.** Enable development voice management only for a new pair. Provider 5.30.0 cannot import an existing SFU app. Keep the option enabled after creation.
- **Media.** Only include environments where you want to create new tokens. This requires Account API Tokens Write permission. Each token gets [R2 object read/write access](https://developers.cloudflare.com/r2/api/tokens/) to one media bucket. The helper synchronizes the S3 key pair from state. Existing tokens are not revoked. Keep managed environments in the list after creation.
- **External media keys.** Without managed tokens, supply `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` for `streamlocal-test` in `.dev.vars` and for `streamlocal-prod` in `.env.production`. External development voice credentials also belong in `.dev.vars`. If synchronization stops because a value is missing, fill it in and rerun the matching sync command.
- **JWT.** Keep an existing signing key when moving to a new checkout. A missing or blank value generates a new key locally. Deploying that key invalidates existing sessions.

The [sync reference](../README.md#what-gets-synchronized) covers all nine Worker settings. Both environment files are written with mode 600. Run `npm run infra:sync:dev` or `npm run infra:sync:prod` to repeat synchronization from state without provisioning or deploying.

## Local development

Run `npm run infra:apply:dev`. With external voice and media credentials, a fresh stack creates D1, Turnstile, private R2, CORS and lifecycle rules. Expect no production changes. Keep media private. Signed browser requests use the real development bucket even with local Worker bindings.

Initialize the local database for Vite and the separate remote development database. Authenticate Wrangler before the remote command.

```bash
npx wrangler d1 migrations apply CLIENT_ERRORS --env development --local
npx wrangler d1 migrations apply CLIENT_ERRORS --env development --remote
npm run dev
```

Use `http://localhost:5173` or `http://127.0.0.1:5173`. The development command does not deploy a Worker. Both environments expire media under `rooms/` after two days, assuming the default one-day room lifetime.

## Production

The production state key is unchanged. Terraform moves the existing SFU and TURN addresses to indexed instances when introducing optional development voice provisioning. Review the first production plan for moves without replacements.

Run `npm run infra:apply:prod` and review the changes to `wrangler.jsonc`. The helper synchronizes `.env.production` locally. Follow the [deployment instructions](../README.md#3-deploy) to upload changed secrets and deploy the Worker.

Cloudflare provider 5.30.0 returns an SFU `uid` without the `app_id` it requires for refresh. After creation the helper checks the output ID and fills the missing state field using a locked state push. If interrupted, retry synchronization for the same environment before planning again.
