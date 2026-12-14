<p align="center">
  <img src="assets/app-icon.png" width="92" alt="Pochi, a scowling white puppy with a navy eye patch and one ear curled into an @ sign">
</p>
<h1 align="center">Pochi Fetch</h1>
<p align="center"><strong>Take a post to the AI or project you already use.</strong></p>
<p align="center"><a href="https://pochi-fetch.sou-nozaki.workers.dev/"><strong>Try Pochi on your phone</strong></a> · <a href="docs/CONNECT.md">Connect an agent</a> · <a href="docs/DESKTOP.md">Run it locally</a></p>

You see a chart on X. Checkout completion went from 42% to 54%. Instead of losing it in bookmarks, ask what changed, bring the evidence to an existing conversation, and tell Pochi what actually worked for you.

**Community beta:** works in a browser, with no required app, extension or API key to try a draft. **Pochi is not a live X account.** The public site does not read a timeline, fetch a pasted link, accept DMs or post replies. Start with a screenshot or selected text. X integration is [separate and off by default](docs/X.md).

<p align="center">
  <img src="docs/images/welcome.png" width="29%" alt="Guest screen with a passkey and a sample chart option">
  <img src="docs/images/chart.png" width="29%" alt="A cropped example chart ready for a T3 Code draft">
  <img src="docs/images/agent-reply.png" width="29%" alt="An isolated test client returns a private reply to a queued question">
</p>
<p align="center"><sub>Actual browser views with fictional data. The last reply comes from a test client, not a model.</sub></p>

## Try it

1. Open [Pochi](https://pochi-fetch.sou-nozaki.workers.dev/) in Safari or Chrome. **Try a chart first → Review** makes a real draft with a fictional example. Nothing is sent automatically.
2. For your own post, choose **Make a draft without signing in**. Add the useful text, or choose **Other AI app** and attach a screenshot. Crop out names and messages. Review, then share with a compatible app. If it accepts only images, copy the text too.
3. To keep working across visits, choose **Start with a passkey**. Use your device's screen lock and keep access to the passkey. No email or password reset. You can skip AI setup and keep notes.

### Where can I send it?

| I want to… | Use | What happens |
| --- | --- | --- |
| Ask about an image or post | **Private Q&A** | Connect your own [OpenRouter](community/PROVIDER.md) account. Only free models are requested; availability varies. It is not a ChatGPT or Claude subscription login. |
| Work in T3 Code | **T3 Code** or **Connect → New shortcut** | Draft in a new or existing conversation. Choose a repository, existing skill, or model where supported. Check the prompt before sending. |
| Get an answer back from an agent | **Connect → Connect an agent** | Connect a compatible app to one private inbox. Review and queue a message. Ask the agent to check Pochi and reply. [Setup and examples](docs/CONNECT.md). |
| Use any other AI | **Other AI app** | Share the message and crop through the device's share sheet, or copy the message. This does not sign Pochi into that app. |
| Run my own tools | [Private companion](docs/DESKTOP.md) | Local Ollama answers, reviewed direct sends to T3 Code, Claude Code, Codex or OpenCode, and a registered T3 workflow. Uses your computer's permissions and billing, not the community site. |
| Reuse a saved design | **Post text → Import from Xbrain** | Pick a single reference from a supported JSON file. Pochi doesn't import your library as preferences. [Formats and other projects](docs/INTERCHANGE.md). |

### Give a destination a short name

Create a shortcut called `checkout`. Choose **T3 draft → Use an existing one** and paste the thread link **once**. Add an installed skill under **Skill and model** if useful. Next time, just type this **in Pochi**:

> #checkout Compare this chart with our funnel. Propose a small test and a rollback condition. Don't change the site yet.

A direct T3 link contains text and may appear in browser history. For a real picture, first review a connected vision model's interpretation, or use **Other AI app** to share the crop itself. A link alone is not the contents of a post.

### Remember the reason, not just the post

Use **Remember my take** → “I prefer the short form, but keep the order summary.” Later add a result: “More people started, but paid orders fell.” Future questions can use matching entries from that memory space. Inspect or turn off notes when reviewing a handoff. Matching uses words, not a trained model, popularity or inferred likes.

Use **Memory → Use in another AI** for a text file from one project without post links. The full JSON download includes all visible notes and source links. You can forget any note. Old answers and messages do not change retroactively.

## Local quick start

Use [Node.js](https://nodejs.org/) 22.18 or newer. No local model is required for drafts.

```sh
git clone https://github.com/sonozaki7/pochi-fetch.git
cd pochi-fetch
npm ci --omit=dev
npm start
```

Open [127.0.0.1:4317](http://127.0.0.1:4317/). This database is independent of the public beta. [Phone pairing, models and workflows](docs/DESKTOP.md) · [Local read-only agent tools](docs/AGENT-TOOLS.md) · [Self-host the public service](docs/HOSTING.md).

## Development

```sh
npm ci
npx playwright install chromium webkit
npm run verify
```

This builds the isolated Worker, checks types and automated tests, then runs browser, access-control, agent protocol and optional desktop extension tests. Uses disposable data, test passkeys, and simulated external services, not a real X account or paid model. For a separate full Chromium binary set `CHROMIUM_PATH`. The real temporary tunnel test is **not** part of `verify`. See [verification and limitations](docs/VERIFICATION.md).

## Credits and privacy

Built with the Model Context Protocol TypeScript SDK, SimpleWebAuthn, Cloudflare Workers OAuth Provider, Zod, QR Code Generator, Lucide and Nunito Sans. [What integrates directly and what informed the design](docs/INTERCHANGE.md) · [Asset credits](assets/README.md) · [Software notices](https://pochi-fetch.sou-nozaki.workers.dev/notices.txt).

[Privacy](https://pochi-fetch.sou-nozaki.workers.dev/privacy) · [Report a concern](SECURITY.md) · [MIT license](LICENSE). Third-party software, fonts, and shared content retain their own terms. Pochi Fetch is an independent project, not affiliated with X, T3 Code, or the model providers.
