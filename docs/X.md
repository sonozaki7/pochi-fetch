# X integration: off in the community beta

**There is no public bot handle to tag yet.** Do not send test messages to someone named Pochi. The examples here use a placeholder for a dedicated bot account, not a claimed username. No DM integration is included.

Use the [web app](https://pochi-fetch.sou-nozaki.workers.dev/) today with a crop or selected post text. The URL field preserves a source; it does not scrape or fetch a pasted link. An existing [Xbrain export](INTERCHANGE.md) can provide the text.

## What a connected operator can test privately

| Example typed as a direct mention | Where it goes |
| --- | --- |
| `@yourbot What changed in this chart?` | A private answer in the user's Pochi inbox if a suitable model and source are available. |
| `@yourbot #checkout Compare this with our current checkout.` | A project request to **review**. Never launches code from a post. |
| `@yourbot remember Keep the summary, not the extra step.` | A candidate for a note. The person chooses what to keep. |
| `@yourbot STOP` or `@yourbot START` | Pause or resume intake for that person. |

Use public posts only. A **private answer** does not hide the original public mention. Do not include private notes or business information in X text. Names, incidental mentions, retweets, edited items and instructions quoted in another person's post are not authorization. The source adapter supports a public parent or quoted post and at most one supported photo. It does not reconstruct an entire thread.

## Service operator: community intake

The community build has **no posting implementation**. Private intake needs a separate, authorized X application and a budget for [X API use](https://docs.x.com/x-api/getting-started/pricing) and [X Activity](https://docs.x.com/x-api/activity/introduction). Do not assume an account subscription covers those services. This repository does not register a handle, buy credits or create webhooks.

1. Set up [verified X sign-in](../community/IDENTITY.md) with an exact callback URL. The verified numeric ID is the identity, not a handle typed by a user.
2. For an approved deployment only, provide `X_CLIENT_ID`, `X_CLIENT_SECRET`, `X_BOT_ID` and `X_BOT_HANDLE` without the @ symbol and set `X_ACTIVITY` to `private-mentions`. Configure signed delivery of `post.mention.create` for the bot to `/x/mentions`. Without those settings, the route returns 404.
3. Reading a parent or photo also requires a separately provided `X_LOOKUP_BEARER` and a positive `X_LOOKUPS_PER_DAY` ceiling (up to 1,000). This is not a monetary cap. Billing for other operations or delivery is separate.
4. Each person must link their X identity and explicitly opt into receiving mentions. New signed events are checked for the intended bot, author, age, consent, pause state and duplicates. Pochi doesn't include private notes in automatic community answers. Agent handoff still requires a person to review and queue the item.

The integration has been tested with signed fictional events, **not** a live X subscription. The beta doesn't provide a durable webhook redelivery queue or a production compliance daemon. Validate delivery, recovery, retention, opt-outs and account-level controls in your own approved environment before enabling it for others.

## Single-owner desktop alternative

The optional desktop bridge uses the official [xurl](https://github.com/xdevplatform/xurl) tool's separately authorized app. A dedicated operator supplies `POCHI_X_APP`, `POCHI_X_OWNER`, `POCHI_X_OWNER_ID`, `POCHI_X_BOT` and `POCHI_X_BOT_ID`. Use exact handles without @ and separate numeric IDs. `POCHI_X_REQUESTS_PER_DAY` defaults to 60 API calls, not dollars or a provider-wide limit. Leaving `POCHI_X_APP` unset disables this bridge.

**Check X now** uses recent search and can incur costs. `npm start -- --listen` additionally polls while the process is alive. `POCHI_X_POLL_SECONDS` defaults to 300 (minimum 60); errors back off and pause after three failures. Check credentials and budget before restarting. Bot identity and the allowlisted sender are checked before processing. The public-reply path is separately disabled by default and is not needed for private use.

## Policy and consent

[X's automation rules](https://help.x.com/en/rules-and-policies/x-automation) require prior written approval for AI-generated automated reply bots. Configuration switches are not approval. Check current rules, consent, [developer policy](https://docs.x.com/developer-terms/policy) and [agreement](https://docs.x.com/developer-terms/agreement) before any deployment. Do not use this to mass-reply, scrape, train on X content or redistribute someone else's posts.

Pochi expires X intake items from view after 24 hours. The desktop periodically purges expired items; the community profile removes them on the next read or write, not at a guaranteed wall-clock deletion time. Explicit notes and manual imports are separate. Follow any stricter obligations that apply to you.
