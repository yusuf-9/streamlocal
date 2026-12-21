# Terraform provisioning for Streamlocal

Approved by the owner on 2026-12-21 under [OQ-20](../planning/OPEN_QUESTIONS.md#oq-20--terraform-provisioning-for-streamlocal--2026-12-21).

## Decision

Allow Terraform to provision Cloudflare resources for reproducible setup across accounts. Keep Wrangler responsible for application deployment, bindings and migrations. Keep manual deployment and defer GitHub Actions to a separate decision.

## Scope and safeguards

- Create a private R2 bucket for Streamlocal state outside the application stack. Reuse the existing Cloudflare user token for R2 backend authentication per the owner amendment in OQ-20. Verify locking before concurrent use.
- Keep media private and serve it through the authenticated Worker. Manage only project hostnames in the existing DNS zone.
- Review existing Realtime SFU apps and TURN keys before provisioning. Reuse compatible resources where possible. Exclude replacements and deletions from the initial plan.
- Review the Terraform plan before applying it. Keep credentials, state and saved plans out of Git.

## Consequences

Operators must maintain Terraform, protect state and protect the shared user token, which grants account-wide R2 access. Manual provisioning remains available for self-hosting.
