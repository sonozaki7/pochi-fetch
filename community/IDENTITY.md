# Pochi accounts

Use a passkey for one-tap signup without an email or a password. Your browser asks you to unlock the device. Pochi gets a public credential, not your fingerprint, face or device PIN. On the next visit choose **Sign in**, not **Create account**. Another new passkey creates a separate account. If your phone's in-app browser does not support passkeys, open the same link in Safari or Chrome.

**Keep a recovery path.** Before relying on an account, check whether your passkey is available on another device or connect X where available. There is no password reset. A passkey for one domain will not work on a different domain.

**Continue with X** works only when an operator has configured an X application. Connecting X while already signed in links that X account to the current Pochi account. Signing in with X while signed out creates or reopens the account associated with that verified numeric X ID. Pochi does not merge accounts by handle or email.

## Operator setup

- Set the canonical origin to the **one stable HTTPS address** people use, without a path or a trailing slash. Do not derive it from a request header. For development only, use `http://localhost:<port>`. Do not collect real passkeys on temporary test domains.
- Use a dedicated, strongly consistent database per deployment. The adapter must treat expired rows as absent, remove them regularly, and make `take`, `create` and `compareAndSet` atomic. Public sign-in endpoints need rate limits and HTTPS. Disable caching, third-party scripts, framing and logging of request bodies, credentials, callback URLs and cookies.
- Optional [X authorization](https://docs.x.com/fundamentals/authentication/oauth-2-0/user-access-token): set exactly `https://your-host/auth/x/callback` as the redirect URL. Supply the client ID and, for a confidential app, the client secret through server configuration. Never include the secret in a public bundle. Enable X sign-in only with the appropriate application permissions and budget. This route requests `tweet.read users.read`, calls [GET /2/users/me](https://docs.x.com/x-api/users/get-my-user) to identify the consenting person, and discards the X access token. It does **not** poll mentions, send messages, or authorize a bot to reply.
- Sign-in cookies are server-revocable and expire after 30 days. Deleting a Pochi account invalidates all its sessions immediately. This does not remove the passkey from a person's password manager or revoke third-party keys. The deletion handler must also remove the associated application data and [provider connection](PROVIDER.md).

## Integration

Route `/auth/*` to `identity({origin,store,x?}).handle(request)`. All POSTs require JSON and the same Origin. Return the response unchanged, including Set-Cookie headers and redirects.

- `GET /auth/session` returns `{user,xEnabled}`.
- `POST /auth/register/options` or `POST /auth/login/options` with `{}` returns options for [SimpleWebAuthn](https://simplewebauthn.dev/docs/packages/browser). POST the complete result from `startRegistration({optionsJSON})` or `startAuthentication({optionsJSON})` to the matching `/verify` endpoint, without an extra wrapper.
- `POST /auth/x` with `{}` starts sign-in. For an existing passkey account, ask for explicit consent to associate it with X and send `{link:true}`. Navigate to the returned `url`. The callback redirects to `/` on success or `/?auth=failed` or `/?auth=cancelled` on failure.
- `POST /auth/logout` with `{}` ends the current session.
- For private actions, use only `await auth.user(request)` as the account authority. Never accept a user ID from a form. `sessionId(request)` is a digest for binding the current session to a provider connection; it is **not** an authentication check. Use `userForX(id)` only with an author ID independently verified by the X API. Call `deleteUser(user)` only after authenticating an explicit deletion request.

Run `node --test community/identity.test.ts` for local cryptographic fixtures, isolation tests and a simulated X service. These do not prove that a physical phone or a live X account can sign in.
