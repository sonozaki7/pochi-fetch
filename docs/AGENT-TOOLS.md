# Use Pochi from your own agent

In a **private** chat, try: “Find my latest checkout idea in Pochi. Compare it with my earlier results and suggest one experiment. Don’t change anything.”

The local companion speaks [Model Context Protocol (MCP)](https://modelcontextprotocol.io/docs/develop/build-server), a standard way to give an AI app tools. The app starts a process and talks to it over standard input and output (stdio). **No public URL, X token, model key or second bot is needed.** This is read-only: to start work, use Pochi’s separate handoff controls or give your agent an explicit request.

## Connect one project

1. On the companion computer, use Node 22.18+ and run `npm ci`, then `npm start` in this repository. Create an inbox shortcut such as `cart` for project `checkout`, and send a test idea to that shortcut. Use a separate project for unrelated work.
2. In the AI app choose a **local stdio server**. Name it `pochi-checkout`, use command `node` and give it these three arguments: `/absolute/path/to/pochi-fetch/src/cli.ts`, `mcp`, `checkout`. Replace the example path and project. If the app cannot find Node, use the full path printed by `node -p process.execPath`. If using a custom `POCHI_HOME`, set that same directory for this process.
3. Reconnect the client and ask it to call `pochi_list`. Check that the response names the expected project and test idea. Remove or disable the server in the client to disconnect.

The process needs the **same local data folder** as the companion, not a cloud chat account. It can read existing items while the web app is closed. Typing the server command in a shell waits silently for protocol messages; it is not an interactive chat.

### Client examples

Use **one** of these options, not all of them. Grant access only to sessions intended to see that project.

- [T3 Code](https://t3.codes/docs/tools): ask T3 to add the command and arguments above **only to the matching project**, not the whole environment. Verify in a supported agent session.
- [Claude Code](https://code.claude.com/docs/en/mcp), [OpenCode](https://opencode.ai/docs/mcp-servers/), [Codex](https://developers.openai.com/codex/mcp/) and [Hermes](https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp/) accept local commands. Check the client’s scope first: some settings apply across projects or an entire profile. Keep local paths out of shared configuration.
- [OpenClaw](https://docs.openclaw.ai/tools/mcp): choose **Settings → MCP → Add server → Stdio** on a private gateway. Don’t enable it for a public reply channel.

```sh
# Pick one, substituting the absolute path and project.
claude mcp add --scope local --transport stdio pochi-checkout -- node /path/to/pochi-fetch/src/cli.ts mcp checkout
opencode mcp add pochi-checkout -- node /path/to/pochi-fetch/src/cli.ts mcp checkout
codex mcp add pochi-checkout -- node /path/to/pochi-fetch/src/cli.ts mcp checkout
hermes mcp add pochi-checkout --command node --args /path/to/pochi-fetch/src/cli.ts mcp checkout
```

## Four read-only tools

| Tool | Example arguments | Result |
| --- | --- | --- |
| `pochi_list` | `{"limit": 5}` | Pending request previews, newest first. Pass `nextOffset` as `offset` for the next page. |
| `pochi_read` | `{"id":"<from list>"}` | The request, source text, link and any unverified interpretation. Never image bytes. |
| `pochi_taste` | `{"query":"checkout completion"}` | Matching words in explicit decisions and results, not guesses from likes. |
| `pochi_brief` | `{"id":"<from list>"}` | A draft brief with relevant decisions. Read a chart in Pochi first. |

“Pending” means an unexpired send request for the exact project, without an error or a recorded handoff attempt. It includes requests prepared for **any shortcut in that project**. It excludes ordinary questions, save requests and public replies. Reads do not claim, finish or acknowledge work. A manually opened draft or an action elsewhere can still appear here. Check what already happened before starting anything.

The bridge does not expose shortcut settings, local paths from configuration, credentials or run history. It withholds fields that resemble common secrets or file paths, but cannot identify every private fact in free text. **Never put credentials in a post or note.** The client and its model can retain whatever they read. Project filtering is not an operating-system sandbox: a program with file or shell access as you may have broader access.

## Combine with existing skills

The optional [Pochi skill](../skill/pochi/SKILL.md) guides a compatible agent; it does not install a connector. For example, have an already authorized [Xbrain skill](https://github.com/corespeed-io/xbrain/blob/main/SKILL.md) retrieve a saved design, then compare it with Pochi’s recorded results. A bookmark is not an endorsement. This bridge does not install other projects, run background imports or grant account access.

The [stdio tests](../test/mcp.test.ts) exercise the real command with the official SDK’s 2025 and 2026 protocols and an isolated local database. Those checks are not live tests of every client or provider listed above.
