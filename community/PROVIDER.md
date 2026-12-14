# Connect a personal AI account

**Sign in to Pochi → Connect OpenRouter → approve on OpenRouter.** Pochi asks for a connection to your own account, not a password, another person's model, or access to your files. The authorization screen is controlled by OpenRouter. An existing ChatGPT or Claude chat subscription is not an OpenRouter account.

- Pochi requests only the [free model router](https://openrouter.ai/openrouter/free). The actual model can vary. It sends a zero price ceiling for input, output, requests and images. No paid model fallback, web search, tools or automatic retries. If a free model that can handle the request isn't available, try again later or use just text. Provider rate limits still apply.
- **There is no purchase step.** The [OpenRouter authorization form](https://openrouter.ai/docs/guides/overview/auth/oauth) requires a positive limit. Pochi prefills the smallest valid limit, US$0.01, and a 30-day expiry. The limit is not a charge. You can change either value on OpenRouter. They are limits for the issued key, not a request to use paid models.
- When you ask, the question, selected post text, cropped picture and relevant notes are sent to OpenRouter and the selected model provider. Pochi uses the [provider data policy filter](https://openrouter.ai/docs/guides/routing/provider-selection#requiring-providers-to-comply-with-data-policies). This is not a guarantee that no data is ever retained. Check your crop and don't send private account details or confidential material.
- **Disconnect** deletes Pochi's encrypted credential and cancels in-progress sign-ins. It cannot recall a request already sent. To revoke the key at its source, also remove “Pochi Fetch” in [OpenRouter keys](https://openrouter.ai/settings/keys). If access expires, disconnect and reconnect.

## For operators

Set `POCHI_VAULT_KEY` through the host's private secret manager to **32 random bytes encoded as base64 or base64url**, separately for each installation. Never commit it or put it in a browser bundle. Changing it makes old connections unreadable. Preserve the previous secret during a controlled migration, or ask people to disconnect and reconnect.

Only trust the user ID and session hash returned by the authenticated server-side session. Use the fixed HTTPS site origin, not a caller's Host header. Reject cross-origin writes. The provider redirects to `/link/callback` using a top-level GET, so the sign-in cookie must work with SameSite=Lax. Do not log callback query strings, provider request bodies, or authorization headers. Redirect to a clean URL after success or failure and disable caching and referrer propagation. Store one-time challenges with an atomic consume operation; use an atomic compare-and-set on the active credential to prevent simultaneous approvals or a pending callback from overwriting a disconnection.

The provider checks use a fake network and isolated storage:

```sh
node --test community/provider.test.ts
```

Passing them does not prove a person's OpenRouter login, rate limits, model availability or live inference.
