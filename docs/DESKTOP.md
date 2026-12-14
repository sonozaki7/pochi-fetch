# Your private companion

Use this only if you want **your own computer** to answer questions or start real work. The [community site](https://pochi-fetch.sou-nozaki.workers.dev/) does not need it, and cannot reach or synchronize with it.

## Start

Use Node 22.18+ and the source download or Git clone. Inside the project, run `npm ci --omit=dev` once, then `npm start`. Open [the local app](http://127.0.0.1:4317/). The process stays open in that terminal. Stop it with Ctrl+C. No login item is installed. A Node warning about experimental SQLite is normal on some supported versions.

The service listens on `127.0.0.1`, not your network. Its default data directory is `~/.pochi-fetch`. Set `POCHI_HOME` to an existing private folder (permissions 700 on Unix) to isolate a separate profile, and `POCHI_PORT` to change the port. The optional desktop extension expects 4317. Keep local data private; it is not encrypted by this app.

## Choose an answer model

Pochi checks [Ollama](https://ollama.com/) on `127.0.0.1:11434` for downloaded models. To select one you **already have**, set `POCHI_OLLAMA_MODEL` to its exact local tag before starting. Use a vision model for crops. Pochi never downloads a model automatically. If none is ready, save notes or use a draft.

For people who separately choose paid API access, the **desktop only** also recognizes `POCHI_OPENAI_MODEL` with `OPENAI_API_KEY`, or `POCHI_CLAUDE_MODEL` with `ANTHROPIC_API_KEY`. Both values are necessary; a key by itself doesn't enable a provider. Use a private process environment, not source files or command history. These routes can incur fees. Paired phone Q&A and background X answers only use local Ollama; an enabled direct agent shortcut can still use the destination's own plan.

## Pair a trusted phone for an hour

Use [cloudflared](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/) on your own computer. With Pochi running choose **Pair phone → Start a one-hour session**. Alternatively, start with `npm run phone` instead of `npm start`.

1. On the computer, open [Pair phone](http://127.0.0.1:4317/phone).
2. Scan the QR with the phone camera or enter the eight digits on the temporary site. Do not send the QR or code to anyone else. Each code works once, for up to five minutes. A new code does not extend the hour.
3. On the phone, try a screenshot. Personal notes and history are shared with the paired phone. Only project spaces and actions explicitly enabled in **Memory and shortcuts** are also available. Enable only what this device should be allowed to use.
4. Keep the computer awake and online. Cloudflare carries the traffic to a separate, restricted listener. Choose **Stop** on the computer to revoke all sessions early. Exiting the app also closes the link.

The phone UI requires no plugin. The optional [desktop capture extension](../extension/README.md) is independent and runs only on deliberate clicks.

## Direct work, not just links

Start with **Connect → New shortcut**. Choose a short name and the destination. Make a harmless planning request first. Inspect the entire message, including any notes and AI interpretation, before pressing **Send**.

- **T3 draft**: opens a [prompt link](https://t3.codes/docs/prompt-links); never starts a run. A new draft can name a GitHub project and a provider/model pair. For an existing conversation, paste its complete thread link. The text is part of the URL.
- **T3 Code**: requires the `t3` command and an accessible project folder. For an existing conversation, choose **Find idle conversations**. A preflight checks project and environment, rejecting busy, waiting, archived, settled and child threads. A direct send uses the destination's existing permissions. Pochi reads T3 back for the submitted text. Confirmation is not proof that the requested work finished.
- **Claude Code, Codex or OpenCode**: install and sign in to the relevant command on this computer independently. Set the project folder. To resume, use the exact session ID rather than “last”. The default requests planning or read-only mode. Editing is a separate opt-in. The destination's policies, sandbox, authentication and billing still apply. Some clients may require interaction in their own app. Uses native executables on PATH, not shell aliases or Windows command wrappers.
- **Skill**: choose an installed skill in **Skill and model**. Pochi asks the agent to use it, and to say if it isn't available. This does not install or prove execution of a skill.
- **Agent inbox**: for a project-local, read-only agent connection, see [Agent tools](AGENT-TOOLS.md). This is distinct from the [community inbox](CONNECT.md).
- **T3 workflow**: requires a previously registered workflow accepting `{"pochiId":"<receipt ID>","project":"<space>"}`. The key is unique to that handoff. In the trusted local workflow, call `node src/cli.ts brief <receipt-ID>` from this checkout with the same data directory to retrieve the reviewed text. Pass the ID as a separate argument; never interpolate the retrieved text into a shell script. This option does not install or enable Workflows.

The app records an attempt before launching. If it cannot confirm the result, it marks the attempt uncertain and won't send the same item to that destination again. Inspect the target before trying another route. Removing a Pochi entry doesn't cancel outside work or recover spent credits.
