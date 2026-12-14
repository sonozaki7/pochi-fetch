# Beta verification

## 0.1.4 · Cherry red and ink

Checked the scowling avatar in circular crops from 20 to 116 px on light and dark backgrounds, and the matching icons in the app and extension. Black text on the cherry accent has a 4.72:1 contrast ratio. The release passed 46 tests, 172 layout checks at the six widths below, selected accessibility checks, and the local community and extension workflows. Phone screenshots use fictional data.

In a local check with fictional X posts, a bare handle and an incidental mention were ignored. A direct question, a project shortcut and a request to remember something parsed as different requests. This is not live X delivery. The public beta still has no bot account connected.

## 0.1.3 · Pochi’s scowl

Checked the round icon on light and dark backgrounds at 20, 32, 38, 48, 64 and 116 px. Both ears fit the round crop. Refreshed the three phone screenshots using fictional data. The build, type check, 46 tests, local community workflow and 172 Chromium and WebKit layout checks passed at the six widths below. The extension check passed separately using the installed Chrome for Testing via `CHROMIUM_PATH`.

## 0.1.2 · Wink and periwinkle

The new face retains the raised @ ear. Checked the round avatar at 20, 32 and 48 pixels, the app colors on small and large screens, and the packaged artwork. The local release checks passed 46 automated tests, 172 browser layout states at 320, 375, 390, 768, 1024 and 1440 px, selected accessibility checks, and the community and extension workflows with fictional content. The sample chart keeps the same values.

## 0.1.1 · Pochi’s mention ear

The avatar, app icon and optional extension use the same artwork. Checked the circular crop at 20, 32 and 48 pixels on light and dark backgrounds and refreshed the phone screenshots with fictional data. The release passed 46 automated tests, 172 browser layout checks across six widths, the local community workflow and the isolated extension check. No X account or real model was used for this design change.

## 0.1.0 · First community beta

These are development and launch checks, not a promise of support for every browser, model, client or X subscription.

| Area | Verified | Not established |
| --- | --- | --- |
| Phone layout | Headless Chromium and WebKit at 320, 375, 390, 768, 1024 and 1440 px. Includes long text, touch controls, cropping, keyboard use, failure screens and automated accessibility checks. | Every device, assistive technology or in-app browser. |
| Mobile sharing | An iPhone 17 Pro simulator opened the live sample chart, reviewed the T3 draft and opened the native share sheet. Nothing was sent. | Physical-device use, Android emulator (did not start), or delivery into a particular app. |
| Passkeys | Two isolated browser contexts on the live site registered with virtual authenticators, tested sign-out and sign-in, checked account boundaries and removed their own accounts. | A specific user's physical passkey or cross-device sync. |
| Time to first use | The automated live test reached a first draft in under five seconds on one run. | Human onboarding in under one minute, especially with provider consent or client setup. |
| Agent inbox | The official MCP client used OAuth approval, both 2025 and 2026 protocol styles, reviewed queueing, reply, duplicate protection and revocation on the live site. A local check also renewed credentials. | A production coding agent, automatic execution or a paid model. |
| Community answer | The live sign-in handoff was checked up to the provider. In a local Worker the simulated provider cancelled and accepted sign-in, received a chart with selected notes, returned an answer, and disconnected. The image was not stored. | A real person's OpenRouter consent or free model availability. |
| Private answer | A local Qwen vision model read 42% and 54% from a fictional chart image and reported the 12 percentage point difference. | Correct interpretation of unseen images or model results in general. |
| Private phone link | A real temporary tunnel and a mobile-size WebKit browser exercised QR pairing, duplicate-code rejection, a draft, blocked desktop controls and disconnection. | Any person's physical handset pairing or permission to keep the tunnel open. |
| Direct sends | Tests with controlled command responses check exact target selection, review, blocked busy threads, launch receipts, read-back and uncertain outcomes. | A real Claude Code, Codex, OpenCode, T3 thread or workflow launch. |
| X | Synthetic posts and signed event fixtures check author identity, consent, duplicate handling, pause, budgets and blocked posting. | Live posting, a bot handle, X approval, a paid API request or a webhook subscription. |

## Reproduce locally

Run `npm ci`, `npx playwright install chromium webkit`, then `npm run verify` with Node 22.18+ on a trusted development computer. Set `CHROMIUM_PATH` to a full Chromium for Testing binary if needed for extension tests. The browser checks use temporary profiles and a local Worker with external services blocked or simulated. No installed extension or personal browser profile is used.

- `npm run check`: TypeScript and focused tests.
- `npm run build`: rebuild icons, shared browser logic, hosted service, static assets and third-party notices.
- `npm run test:community`: passkeys, provider, OAuth and agent handoff. Do not set `POCHI_TEST_SITE` for local tests; it switches to live, disposable account creation.
- `npm run test:ui`: multi-width layout and accessibility checks. Optionally set `POCHI_UI_ARTIFACTS` to a private output directory for screenshots.
- `npm run test:extension`: fictional X tab in an isolated profile, single-use handoff, disposable receiver.
- `npm run test:phone`: **not in verify**. Only run on your own fresh, dedicated test installation with an active one-hour tunnel and no paired phones. It consumes a new pairing invitation.
- `npm run package`: make source and optional unpacked-extension ZIPs with SHA-256 checksums. Run in a clean verified Git checkout, not from an extracted source archive.
