# Infrastructure and deployment — V1

Decisions 149–153. This specification supersedes earlier CI/CD requirements.

## Provisioning and environments

Maintain local development and production only. Provision Cloudflare Realtime SFU application, TURN service, private R2 bucket and Turnstile widget. Configure R2 CORS to allow the intended application origins and required methods and headers. Configure Worker bindings, SQLite Durable Object migrations, static assets and non-sensitive variables in `wrangler.jsonc`. Manual provisioning and Terraform are supported under [ADR 0008](../adr/0008-terraform-provisioning.md). Keep Terraform state in a separate private R2 bucket and review the plan before applying. No Pulumi or setup wizard.

Use separate local and production credentials. Store local secrets in gitignored `.dev.vars`; provide `.dev.vars.example` with placeholders. Configure production secrets with `wrangler secret put`. Never expose infrastructure credentials in client configuration. Deploy manually with `wrangler deploy` (or the npm deploy script). No GitHub Actions or CI/CD pipeline in V1.

For a deployed bucket, allow the exact browser origin, methods `GET` and `PUT`, and request headers `Content-Type`, `Cache-Control`, `Range`, and `Authorization` in R2 CORS. Safari can request permission for `Authorization` during preflight after the Worker’s 307 redirect. The participant JWT must stay on the Worker request. The signed URL authorizes the R2 GET.

Set the bucket name on the Worker's `MEDIA` binding. The S3 signer takes its bucket name from that binding's configuration. A private bucket does not need an R2 public URL or custom domain. Configure a bucket lifecycle expiry rule for the `rooms/` prefix with an age longer than the configured room lifetime as a backstop for media that arrives after the delayed cleanup sweep. Room alarms still perform normal deletion. See [R2 lifecycle rules](https://developers.cloudflare.com/r2/buckets/object-lifecycles/).

## Local quality gates

Use Husky pre-commit hooks. Run Prettier formatting on every branch. On `main`, additionally run ESLint, TypeScript checking and all automated tests. Failed checks block commits. Run production builds and milestone acceptance tests locally before release. Automated testing scope remains as defined in [TESTING.md](TESTING.md); its CI requirements are superseded by this document.

## npm scripts

| Script           | Purpose                        |
| ---------------- | ------------------------------ |
| dev              | Start local development        |
| build            | Generate production build      |
| deploy           | Build and deploy to Cloudflare |
| typecheck        | TypeScript validation          |
| lint             | ESLint validation              |
| format           | Apply Prettier formatting      |
| format:check     | Validate formatting            |
| test             | Run all automated tests        |
| test:unit        | Run unit tests                 |
| test:integration | Run integration tests          |
| test:e2e         | Run Playwright tests           |

Hooks invoke the scripts instead of duplicating commands.

## Deployment configuration

| Variable                            | Default |
| ----------------------------------- | ------: |
| ROOM_MAX_PARTICIPANTS               |      20 |
| ROOM_TTL_SECONDS                    |   86400 |
| PARTICIPANT_RECONNECT_GRACE_SECONDS |     120 |
| CHAT_MAX_MESSAGE_LENGTH             |    2000 |
| WS_REQUEST_TIMEOUT_MS               |   15000 |

Define the application defaults under top-level `vars.APP_SETTINGS` in `wrangler.jsonc`. The application build merges them with the selected environment’s `vars.APP_SETTINGS` and validates the result before compiling the Worker and the public browser settings. Participant capacity includes disconnected participants within their grace period. No global room limit or application-level rate limiting. Other video, voice and security configuration remains governed by the corresponding specifications. The default video source limit is 2 GB (2,000,000,000 bytes).

## Self-hosting documentation

[README.md](../../README.md) must document prerequisites, dependencies, manual resource provisioning, R2 CORS, environment variables and defaults, secrets, local development, production deployment, updating deployments, infrastructure usage limits and potential costs. No dedicated documentation website in V1. Exact provider setup commands and current quotas should be verified when implementing the README.

## Superseded decisions

Decision 147's CI workflow, PR checks and automatic production deployment are replaced by local hooks and manual deployment. No change to automated test coverage or milestone acceptance testing.

## Diagnostics storage (OQ-19, OQ-21)

Provision separate D1 databases and apply [the migrations](../../migrations/) before deploying each environment. Bind each as `CLIENT_ERRORS`. The hourly cron removes errors and bug reports at least 30 days old. Daily counters remain indefinitely. See [the setup and lookup instructions](../../README.md#client-error-reports).
