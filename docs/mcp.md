# FAYAA MCP server

Public MCP endpoint so people can use FAYAA from Claude (custom connectors),
Claude Code, ChatGPT, Cursor and any other MCP client, on their own account and
credits.

- **URL:** `https://mcp.fayaa.tech/mcp` (also works at `https://fayaa-studio-server.fly.dev/mcp`)
- **Transport:** Streamable HTTP, stateless (POST only)
- **Auth:** OAuth 2.1 with PKCE and dynamic client registration, or a FAYAA API key
  (`Authorization: Bearer fyak_...`) made on `/connect`
- **Code:** `src/mcp/` (runs inside the Wasp server, no extra Fly machine)

## Endpoints

| Path | What |
| --- | --- |
| `POST /mcp` | MCP JSON-RPC |
| `GET /.well-known/oauth-protected-resource[/mcp]` | RFC 9728 metadata |
| `GET /.well-known/oauth-authorization-server` | RFC 8414 metadata |
| `POST /oauth/register` | Dynamic client registration (public clients) |
| `GET /oauth/authorize` | Validates, then sends the user to `app.fayaa.tech/connect/authorize` |
| `POST /oauth/token` | `authorization_code` (PKCE S256) and `refresh_token` (rotating) |
| `POST /oauth/revoke` | Token revocation |

Access tokens last 1 hour, refresh tokens 90 days. Only SHA-256 hashes of codes,
tokens and API keys are stored (`McpOAuthClient`, `McpAuthorizationCode`, `McpToken`).
Users see and revoke connections on `/connect`.

## Tools

`fayaa_generate_video`, `fayaa_get_video_status`, `fayaa_estimate_cost`,
`fayaa_get_account`, `fayaa_list_videos`, `fayaa_list_models`, `fayaa_cancel_video`.
They call the same operations as the studio (`submitSeedanceVideo`,
`submitLongVideoGenjutsu`, ...), so credits are reserved, charged and refunded
exactly as on the web.

## Going live

1. Merge, then run **Actions → Deploy app**. The server applies the new migration
   on start, and the workflow adds the `mcp.fayaa.tech` certificate to
   `fayaa-studio-server`.
2. Add a DNS record at your DNS provider: `CNAME mcp → fayaa-studio-server.fly.dev`.
   Check with `fly certs check mcp.fayaa.tech -a fayaa-studio-server`.
3. Optional env: `MCP_PUBLIC_URL` (server secret, default `https://mcp.fayaa.tech`),
   `REACT_APP_MCP_URL` (repo variable, the URL shown on `/connect`),
   `PUBLIC_MCP_URL` (marketing site build arg, shown on fayaa.tech/mcp).

## Test it

```sh
npx @modelcontextprotocol/inspector   # then connect to https://mcp.fayaa.tech/mcp
claude mcp add --transport http fayaa https://mcp.fayaa.tech/mcp
```
