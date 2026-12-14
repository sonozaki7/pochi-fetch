# Security and privacy

Pochi Fetch is a beta. The current main branch is the supported version. Do not submit credentials, personal records or production secrets.

## Report privately

If GitHub shows **Report a vulnerability**, use the [private report form](https://github.com/sonozaki7/pochi-fetch/security/advisories/new). Otherwise contact the [maintainer](https://github.com/sonozaki7) privately, or open an issue with just “Please arrange a private security contact.” Do not include details of a suspected vulnerability, private posts, access codes, screenshots, links containing prompts, or user data in public issues. Include the version, affected mode, practical impact and a minimal fictional example only in a private report.

## Boundaries

- The public Worker has no route to the desktop companion. It binds a dedicated Cloudflare database, the approved origin and a key for protecting provider credentials. The operator and hosting provider can access stored text. Private does not mean end-to-end encrypted. See the [privacy notice](https://pochi-fetch.sou-nozaki.workers.dev/privacy).
- Protect your passkey. There is no password reset. A Pochi account does not prove ownership of a social handle. Approve agent access only when you started the request yourself. Check the return host and the inbox. A client-supplied name alone is not proof of identity. Apps connected to an inbox can read pending and future approved messages for it and return one result per item. Remove access in Connect. Never put sensitive information into a public X reply.
- A desktop installation is for one trusted operating-system user. Its loopback service is not a multi-user sign-in boundary. Do not forward that port. Only use the separate short-lived phone listener with trusted devices. A paired phone can see and change personal history and shared spaces, use local inference and start actions allowed by phone-enabled shortcuts. Never share the local QR code or digits publicly. Stop phone access to disconnect all phones.
- A prompt link includes the text. Other apps may store what you share. A direct send to an agent uses **that agent's** permissions, tools, model billing and workspace. A plan mode is not a guarantee of isolation. Do not enable editing or workflow execution for untrusted projects. Treat external content and AI output as untrusted. Check destinations, chart values, notes and scope before sending.
- The app deliberately does not re-send an uncertain agent launch. Check the actual destination and receipt before retrying by any other path. Deleting a local item also deletes its receipt, not an external task or message.
- Disconnect OpenRouter in Pochi and revoke the issued key at the provider if access is no longer needed. Remove affected agent authorizations and end phone access if you suspect a leak. Keep logs, temporary credentials and database files out of Git. Never post a live application secret to get support.
