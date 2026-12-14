# Pochi Fetch for Chrome and Edge

Bring a post into the Pochi app on this computer, without copying a URL or signing in to X through another service.

1. Start Pochi with `npm start` from the main project folder and check that [the local app](http://127.0.0.1:4317/) opens. The extension uses this exact address and port.
2. Visit `chrome://extensions` or `edge://extensions`. Enable **Developer mode**, select **Load unpacked** and choose the folder containing this `manifest.json`. Pin Pochi to your toolbar.
3. On X, pick what to bring over:
   - **Text:** Highlight a passage and right-click **Ask Pochi about this selection**. No screenshot. Open the individual post first if you also want its source link.
   - **Chart or image:** Click the puppy in the toolbar. Crop the screenshot in Pochi before you ask your question. The initial image includes the whole visible tab, including sidebars.
   - **Link only:** Right-click a post's timestamp, then **Send post link to Pochi**. This passes a reference, not the post contents. Select text or capture the chart if you need Pochi to read it without X API access.
4. Choose where to send it in Pochi. Merely opening a capture doesn't ask a model, post a reply or start work.

The browser may group commands under a **Pochi Fetch** submenu. If a capture fails, check that the app is running and click again on the original post. Stay on that tab until Pochi opens. Try a smaller window for large screenshots. The extension does not support chat or account settings.

## What it can see

The extension uses only **activeTab** and **contextMenus**. No content scripts run on X. No feed polling, bookmarks, browsing history, cookies or sign-in tokens are requested. It only handles an explicit click or context-menu action.

A pending capture lives in the extension worker's memory for up to 20 seconds. Its URL carries a one-use reference, not the image, text or post URL. Only the new Pochi tab, at the expected loopback origin, can request that capture. Closing the browser or stopping the worker discards it. Once imported, the app and your selected AI provider have their own data handling rules. Only use a copy of the local app you trust.

## Developer checks (from the repository root)

Run `node --test test/extension.test.mjs` for permission, URL, replay, expiry and tab-switch checks.

With development dependencies and Playwright Chromium installed (`npm ci`, then `npx playwright install chromium`), run `node test/extension-smoke.mjs` to load the extension in an isolated headless profile. Set `CHROMIUM_PATH` if you have a separate full Chromium for Testing binary. The test supplies a synthetic post and a disposable local receiver. It never contacts X.

For the actual local crop dialog instead of the disposable receiver, start a test instance of Pochi on port 4317 and set `POCHI_SMOKE_APP_URL=http://127.0.0.1:4317` for the smoke test. It applies the crop but does not submit it.
