# Self-host a separate community site

For operators only. You do **not** need to do this to use the public beta or the private companion.

The hosted app uses Cloudflare Workers, static assets and one dedicated D1 database. It has no binding to a local computer, desktop credentials, direct agent commands, X posting code, paid AI fallback, public directory of notes, or background scheduler. It is not a way to publish your local listener.

## Before deploying

- Pick a stable, dedicated HTTPS origin, such as a free `workers.dev` address in your own account. Passkeys, authorization callbacks, encryption and agent grants depend on that origin. Changing it is a migration.
- Check your actual account plan, available resources, [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [pricing](https://developers.cloudflare.com/workers/platform/pricing/) and [D1 usage](https://developers.cloudflare.com/d1/platform/pricing/). Do not enable paid features for an included-only deployment. Other projects may share the allowance. App limits are not provider billing controls.
- Set a private reporting channel and update links, identity and privacy information in your fork. Do not reuse someone else's database, credentials or Cloudflare account.
- Use `npm ci`, `npx playwright install chromium webkit` and `npm run verify` in the repository. The smoke tests are local by default. Never run a real phone tunnel test against someone else's pairing invitation.

## Build and publish

1. Create a dedicated database with `npx wrangler d1 create pochi-fetch` in your own confirmed account. Apply the table and indexes in [the schema](../community/schema.sql) to that **new** database using `npx wrangler d1 execute pochi-fetch --remote --file=community/schema.sql`. Keep the database's ID out of public source.
2. Set `POCHI_SITE_ORIGIN` to the full HTTPS origin, with no path or trailing slash, and run `npm run build`. The output under `dist/community` contains a bundled Worker, a public directory and a **template** `wrangler.json`. Local tests use ephemeral storage. The placeholder `LOCAL_ONLY` is deliberate.
3. In your untracked deployment copy of that template set the Worker name, `d1_databases[0].database_name` and `database_id` to your own values. Add `vars` with `ORIGIN` equal to the same HTTPS origin. Leave `DB` as the binding name. Keep the generated asset paths, route exclusions, both compatibility flags (including [fetch_redirect_error](https://developers.cloudflare.com/workers/configuration/compatibility-flags/#reject-redirects-in-fetch)), disabled previews and disabled observability. Regeneration replaces everything under `dist/community`; reapply this configuration on each build.
4. Provision `POCHI_VAULT_KEY` privately for this Worker. Use 32 random bytes encoded as base64 or base64url. Use the secret manager or an interactive `npx wrangler secret put POCHI_VAULT_KEY --config dist/community/wrangler.json` prompt. Never put the key in the configuration, command history, build output or browser. If a new script must be created first, keep it inaccessible until configured. **Do not regenerate the key on redeploy**: doing so makes stored provider connections unreadable.
5. Inspect `npx wrangler deploy --dry-run --config dist/community/wrangler.json`. Confirm only intended files and bindings, then publish from your own account with `npx wrangler deploy --config dist/community/wrangler.json`. Deploy the Worker and assets together. Keep optional X settings absent unless separately approved. No DNS or tunnel is needed.
6. Confirm the live bindings are `DB`, `ORIGIN` and the private `POCHI_VAULT_KEY`. Visit the home and privacy pages; check a guest sample, separate passkey accounts and a draft. Confirm the unconfigured `/x/mentions` returns 404 and `/mcp` requires authorization. Use an isolated client to check queue, reply, revocation and account deletion. A 200 status for the home page does not test these flows.

If a deployment fails, restore the previous known-good Worker **and** assets using Cloudflare's deployment history; keep the database and vault key unchanged. Check schema compatibility before rollback. The initial schema is additive. Use a controlled backup and migration process for later changes.

## Operational limits

This small beta bounds accounts at 100 inbox items, 250 notes, 32 shortcuts and 12 active agent connections, with a shared workspace size limit. There is one in-flight model answer per account. The normal write paths share an application guard of 4,000 counted requests per UTC day plus per-address minute limits. These are not guarantees of availability or precise D1 write counts. Reads, public assets, expiry work and optional X traffic have different costs. Check provider metrics before increasing limits.

[Passkeys and sign-in](../community/IDENTITY.md) · [Personal AI account and revocation](../community/PROVIDER.md) · [Optional X intake](X.md) · [Security](../SECURITY.md).
