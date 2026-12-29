# onetimesecret-mcp

A local, no-account stdio [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server wrapping [OneTimeSecret](https://onetimesecret.com/) Guest API v2.

## Why local and no-account?

- **No signup, no API key:** Calls OneTimeSecret's public Guest API v2 (`us`, `ca`, `eu`, `uk`, `nz`).
- **Own IP, no relay:** Runs locally over stdio, so secrets go directly from your machine to OneTimeSecret with per-user rate limits.
- **Plaintext stays out of LLM transcripts:** Tools read secrets from local sources (or generate them server-side) and never echo `secret_value`, passphrases, or raw payloads back to the model.

## Requirements

- Node.js 22+ (compiled output runs on Node 22+ or Bun).
- Optional: 1Password CLI (`op`) on `PATH` for `conceal_from_1password`.
- Clipboard reading uses `pbpaste` (macOS), `wl-paste`/`xclip`/`xsel` (Linux), or `powershell.exe Get-Clipboard -Raw` (Windows).

## Quick Start

Set `OTS_REGION` to pick the default region (`us`, `ca`, `eu`, `uk`, `nz`). If unset, it defaults to `us`.

### Using `npx` (Claude Desktop, Cursor, etc.)

```json
{
  "mcpServers": {
    "onetimesecret": {
      "command": "npx",
      "args": ["-y", "onetimesecret-mcp"],
      "env": {
        "OTS_REGION": "us"
      }
    }
  }
}
```

### From a local clone

```bash
git clone https://github.com/alvinjchoi/onetimesecret-mcp.git
cd onetimesecret-mcp
npm install
npm run build
```

```json
{
  "mcpServers": {
    "onetimesecret": {
      "command": "node",
      "args": ["/absolute/path/to/onetimesecret-mcp/dist/index.js"],
      "env": {
        "OTS_REGION": "us"
      }
    }
  }
}
```

Or with Bun (runs TypeScript directly):

```json
{
  "mcpServers": {
    "onetimesecret": {
      "command": "bun",
      "args": ["run", "/absolute/path/to/onetimesecret-mcp/src/index.ts"],
      "env": {
        "OTS_REGION": "us"
      }
    }
  }
}
```

## Starter Prompt

Paste this into your AI agent to set up and use `onetimesecret-mcp`:

```text
Add the onetimesecret-mcp stdio server using `npx -y onetimesecret-mcp` (default region `us`, or `ca`/`eu`/`uk`/`nz` via `OTS_REGION`).

When I ask you to share a secret:
- Never ask me to paste plaintext secrets or passphrases into chat, and never read secret files/env vars/clipboard/1Password into your context.
- Use `generate_secret` for new passwords, or `conceal_from_file`, `conceal_from_clipboard`, `conceal_from_env`, or `conceal_from_1password` (`op://...`) for existing secrets.
- For passphrases, only use `passphrase_env` with the name of a local env var.
- Return `share_url` for the recipient, and keep `receipt_identifier` and `receipt_url` private for checking status (`receipt_status`) or destroying an unread link (`burn_secret`).
```

## Tools

| Tool | Endpoint | Purpose |
| --- | --- | --- |
| `generate_secret` | `POST /api/v2/guest/secret/generate` | Generates a random secret server-side and returns share/receipt/burn URLs and metadata. Supports `length` and `character_sets`. |
| `conceal_from_file` | `POST /api/v2/guest/secret/conceal` | Reads a regular local file (up to 1 MiB, strips one trailing newline by default) and conceals its contents. |
| `conceal_from_clipboard` | `POST /api/v2/guest/secret/conceal` | Reads the OS clipboard (`trim_trailing_newline` defaults to `false`) and conceals its contents. |
| `conceal_from_env` | `POST /api/v2/guest/secret/conceal` | Reads a named local environment variable and conceals its value. |
| `conceal_from_1password` | `POST /api/v2/guest/secret/conceal` | Runs `op read --no-newline <ref>` (no shell) strictly for `op://<vault>/<item>/<field>` references and conceals the result. |
| `receipt_status` | `GET /api/v2/guest/receipt/{identifier}` | Returns receipt state, expiration, view count, and URLs. Strips `details.secret_value` if present. |
| `burn_secret` | `POST /api/v2/guest/receipt/{identifier}/burn` | Sends `{ "continue": true }` (and optional passphrase from `passphrase_env`) to permanently destroy an unread secret. |

Common optional options on creation tools (`generate_secret`, `conceal_from_*`):

- `region`: `us` | `ca` | `eu` | `uk` | `nz`
- `ttl`: expiration in seconds (positive integer; server enforces guest limits)
- `passphrase_env`: name of a local environment variable holding a passphrase (raw passphrases are not accepted as tool inputs)
- `recipient`: optional recipient email address
- `share_domain`: custom share domain configured in OneTimeSecret
- `display_type`: `text` | `markdown`

> **No raw `conceal_secret` tool:** Intentionally omitted so agents do not pass plaintext secrets or passphrases through prompts.

## Security

- **Require tool-call approval in your MCP client** for `conceal_from_file`, `conceal_from_clipboard`, `conceal_from_env`, `conceal_from_1password`, and `burn_secret`. Any agent able to invoke `conceal_from_*` without confirmation could be tricked via prompt injection into uploading local secrets and returning a share URL.
- **No redirects, HTTPS only:** Requests use `redirect: "error"` so secret payloads cannot follow `307`/`308` redirects, and `share_domain` / returned URLs must use `https:`.
- **No secret/output echoing:** `secret_value` is stripped from all responses; `stdout` and `stderr` from `op` and clipboard utilities are never returned in error messages.
- **Safe file reads:** `conceal_from_file` opens the target descriptor with `O_RDONLY | O_NONBLOCK`, verifies `fstat().isFile()`, and enforces a bounded 1 MiB read.

## Supported Regions

- `us` — `https://us.onetimesecret.com` *(default)*
- `ca` — `https://ca.onetimesecret.com`
- `eu` — `https://eu.onetimesecret.com`
- `uk` — `https://uk.onetimesecret.com`
- `nz` — `https://nz.onetimesecret.com`

## Development

```bash
npm run typecheck   # tsc --noEmit (src and tests)
npm test            # node --test test/*.test.ts (mocked fetch and CLI deps)
npm run build       # compiles src/ to dist/
npm pack --dry-run  # inspect files included in the published tarball
```

## License

[MIT](LICENSE)
