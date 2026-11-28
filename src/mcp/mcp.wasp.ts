import { action, api, apiNamespace, page, query, route, type Spec } from "@wasp.sh/spec";

import { ConnectAuthorizePage } from "./ConnectAuthorizePage" with { type: "ref" };
import { ConnectPage } from "./ConnectPage" with { type: "ref" };
import { mcpEndpoint } from "./mcpHttp" with { type: "ref" };
import {
  oauthAuthorizationServerMetadata,
  oauthAuthorizationServerMetadataMcp,
  openidConfiguration,
  oauthProtectedResourceMetadataMcp,
  oauthAuthorize,
  oauthProtectedResourceMetadata,
  oauthRegister,
  oauthRevoke,
  oauthToken,
  mcpCorsMiddleware,
  oauthCorsMiddleware,
  wellKnownCorsMiddleware,
} from "./oauthHttp" with { type: "ref" };
import {
  approveMcpAuthorization,
  createMcpApiKey,
  denyMcpAuthorization,
  getMcpAuthorizationRequest,
  getMcpConnections,
  revokeMcpConnection,
} from "./operations" with { type: "ref" };

/**
 * FAYAA MCP server: the public endpoint people add to Claude (custom
 * connector), ChatGPT, Cursor and other MCP clients. It runs inside the
 * existing Wasp server, so it needs no extra Fly machine; mcp.fayaa.tech is a
 * certificate on fayaa-studio-server. See docs/mcp.md.
 */
export const mcpSpec: Spec = [
  route("ConnectRoute", "/connect", page(ConnectPage)),
  route("ConnectAuthorizeRoute", "/connect/authorize", page(ConnectAuthorizePage)),

  apiNamespace("/mcp", { middlewareConfigFn: mcpCorsMiddleware }),
  apiNamespace("/oauth", { middlewareConfigFn: oauthCorsMiddleware }),
  apiNamespace("/.well-known", { middlewareConfigFn: wellKnownCorsMiddleware }),

  api("ALL", "/mcp", mcpEndpoint, { auth: false }),
  api("GET", "/.well-known/oauth-protected-resource", oauthProtectedResourceMetadata, { auth: false }),
  api("GET", "/.well-known/oauth-protected-resource/mcp", oauthProtectedResourceMetadataMcp, { auth: false }),
  api("GET", "/.well-known/oauth-authorization-server", oauthAuthorizationServerMetadata, { auth: false }),
  api("GET", "/.well-known/oauth-authorization-server/mcp", oauthAuthorizationServerMetadataMcp, { auth: false }),
  api("GET", "/.well-known/openid-configuration", openidConfiguration, { auth: false }),
  api("POST", "/oauth/register", oauthRegister, { auth: false }),
  api("GET", "/oauth/authorize", oauthAuthorize, { auth: false }),
  api("POST", "/oauth/token", oauthToken, { auth: false }),
  api("POST", "/oauth/revoke", oauthRevoke, { auth: false }),

  query(getMcpAuthorizationRequest, { entities: ["McpOAuthClient"], auth: false }),
  action(approveMcpAuthorization, { entities: ["McpOAuthClient", "McpAuthorizationCode"] }),
  action(denyMcpAuthorization, { entities: ["McpOAuthClient"], auth: false }),
  query(getMcpConnections, { entities: ["McpToken"] }),
  action(createMcpApiKey, { entities: ["McpToken"] }),
  action(revokeMcpConnection, { entities: ["McpToken"] }),
];
