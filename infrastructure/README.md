# Streamlocal production infrastructure

Terraform manages the production D1 error database, Turnstile widget, private media bucket, CORS and lifecycle rules. The two-day expiry for `rooms/` assumes the default one-day room lifetime. Review the expiry before increasing that lifetime.

## First setup per account

1. Create a private R2 bucket named `streamlocal-terraform-state` outside this stack. Leave public access disabled.
2. Set `CLOUDFLARE_API_TOKEN` in the ignored repository-root `.env.terraform` file with mode 600. An exported value takes precedence. Use a Cloudflare user token with R2, D1 and Turnstile edit access. The Node.js helper verifies it and derives [R2 credentials](https://developers.cloudflare.com/r2/api/tokens/) in memory. These credentials have account-wide R2 access. Never use them as application media credentials.
3. In this directory, copy the two example files without the `.example` suffix. Use the same account ID in both files and choose the production Worker hostname. Use a fresh checkout for another account to avoid carrying over cached backend settings.
4. Check for existing resources before planning. Import existing resources before managing them. Leave existing Realtime apps and TURN keys outside this stack.

## Review from the repository root

Use Node.js 24 and Terraform 1.10 or newer in the 1.x series.

```bash
node infrastructure/terraform.mjs init -backend-config=backend.hcl
terraform -chdir=infrastructure validate
terraform -chdir=infrastructure test
node --test infrastructure/terraform.test.mjs
node infrastructure/terraform.mjs plan
```

Review the plan before applying. Keep state locking enabled and verify lock contention before allowing concurrent runs. State can contain the Turnstile secret. Keep state, credentials and saved plans out of Git.

After provisioning, update the production D1 ID and Turnstile site key in `wrangler.jsonc` from the public outputs. Follow the [deployment instructions](../README.md) for Worker secrets, migrations and manual deployment. Configure the Worker custom domain separately. Never attach the media bucket directly to a public hostname.
