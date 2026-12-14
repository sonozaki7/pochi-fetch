# Connect an AI app to one private inbox

**No install is required on the phone.** If your AI app accepts a remote Model Context Protocol (MCP) server with browser sign-in, it can pick up reviewed Pochi messages and return text. If it doesn't, choose **Other AI app** in Pochi and share the message instead. A provider subscription alone does not grant connector access.

## First connection

1. On [Pochi](https://pochi-fetch.sou-nozaki.workers.dev/), choose **Start with a passkey** or sign in. No model key is needed for an inbox.
2. In your AI app, add a remote MCP server (Streamable HTTP). Copy the address from **Connect → Connect an agent**, or use:

   ```text
   https://pochi-fetch.sou-nozaki.workers.dev/mcp
   ```

3. Start sign-in **from that app**. In the browser, sign in or create your passkey, check the app and return address, then choose one inbox. With no inbox yet, Pochi offers to create `#agent`. Don't approve unsolicited links. A local client may return to `127.0.0.1` on the computer where you started it.
4. In Pochi, type `#agent Compare these two checkout patterns. Suggest a test.` Add the post text. Tap **Review → Queue for #agent**. The app sees only the exact message you approved. A preview alone shares nothing.
5. In a private conversation with your agent, ask: “Check my Pochi inbox. Read the latest request, propose one test, and send the result back through Pochi. Don’t change the project.” In Pochi, open the item and tap **Check for reply**.

**Queuing is not execution.** The agent must check the inbox when you ask it or through a workflow you already control. Pochi doesn't turn on automations or run your computer. Your own provider's pricing and tools apply. No app is entitled to run a command because of something in a post.

## Two optional client examples

Use only one client you trust. Review its configuration scope before running these commands. They modify **your AI client's settings**, not the phone or the server.

[Claude Code](https://code.claude.com/docs/en/mcp), from your chosen project:

```sh
claude mcp add --transport http pochi https://pochi-fetch.sou-nozaki.workers.dev/mcp
```

Open `/mcp` in Claude Code and authenticate if prompted.

[Codex](https://developers.openai.com/codex/mcp/), in your private user configuration:

```sh
codex mcp add pochi --url https://pochi-fetch.sou-nozaki.workers.dev/mcp
codex mcp login pochi
```

Other clients, including [OpenCode](https://opencode.ai/docs/mcp-servers/), have their own remote-server settings. Client, plan, administrator policy and protocol support vary. The tested integration is the official MCP client, not each branded app or subscription. For T3 Code, [prompt links](https://t3.codes/docs/prompt-links) work without this connection. For a **local** project use the [different read-only tools](AGENT-TOOLS.md).

## Build an adapter

- The remote endpoint uses OAuth authorization code with PKCE S256 and an inbox-specific grant. Use the discovery metadata in the `401` response; do not copy cookies or personal API keys. Only request `pochi:inbox`. Sign-in and approval are separate.
- `pochi_list({})` → up to 15 open items, oldest first. If `nextOffset` is present, pass it as `offset`. `pochi_brief({id})` returns the approved text, not image files or a general notes search.
- `pochi_reply({id,reply})` → saves one private plain-text result up to 6,000 characters. An identical retry is safe. A different answer cannot overwrite it. Items disappear from the pending list after a reply. Check for duplicate work before acting.
- Use [this optional inbox skill](../skill/pochi-inbox/SKILL.md) as a guide, or [the client example](../test/agent-smoke.mjs) as an implementation reference. The sample uses fictional content and disposable credentials.
- Access is limited to one inbox for up to 30 days. All apps you connect to that inbox can see pending and future approved tasks there. Give different projects or agents separate inboxes. Use **Connect → Disconnect** to revoke a grant. Deleting a shortcut also removes its grants. Recreating the same name does not restore them. Revocation cannot delete copies already held elsewhere.

The public site cannot directly run a local shell or read any project folder. For an intentionally reviewed local run, see [the private companion](DESKTOP.md).
