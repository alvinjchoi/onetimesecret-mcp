# onetimesecret-mcp

A local, no-account stdio [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server wrapping [OneTimeSecret](https://onetimesecret.com/)’s Guest API v2.

> **Status:** Scaffolded — ready to implement.

## Why local & no-account?

- **No signup, no API key:** Uses OneTimeSecret’s public Guest API v2 (`us`, `ca`, `eu`, `uk`, `nz` regions).
- **Own IP & zero relay liability:** Runs locally over stdio (e.g., via `npx` or Bun), so secrets never pass through a third-party proxy server and rate limits stay per-user.
- **Plaintext stays out of the LLM:** Designed around safe tools that avoid putting real credentials into chat transcripts or model API calls.

## Planned MCP Tools

- `generate_secret` — calls `POST /api/v2/guest/secret/generate` so the password is created server-side and only the one-time share URL + receipt URL are returned to the agent.
- `conceal_from_file` — reads a secret from a local file path, posts it directly to `POST /api/v2/guest/secret/conceal`, and returns only the share/receipt URLs.
- `conceal_from_clipboard` — reads from the local OS clipboard and conceals it without echoing plaintext to the model.
- `conceal_from_env` — reads a named local environment variable and conceals it without echoing plaintext.
- `conceal_from_1password` *(optional)* — resolves an `op://` reference locally via the 1Password CLI (`op read`) and conceals it directly.
- `receipt_status` — checks receipt metadata (`Show Receipt`) to see if a link has been viewed or burned.
- `burn_secret` — destroys an unread secret immediately (`Burn Secret`).

> **Note:** Intentionally avoids a raw `conceal_secret({ secret })` tool by default so agents don't pass real passwords through LLM prompts.

## Supported Regions

- `us` — `https://us.onetimesecret.com` *(default)*
- `ca` — `https://ca.onetimesecret.com`
- `eu` — `https://eu.onetimesecret.com`
- `uk` — `https://uk.onetimesecret.com`
- `nz` — `https://nz.onetimesecret.com`

## License

TBD.
