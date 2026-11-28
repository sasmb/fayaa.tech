/**
 * POST /mcp: the FAYAA MCP endpoint (Streamable HTTP transport, stateless).
 * Every request carries a bearer token (OAuth access token or FAYAA API key)
 * and gets a fresh MCP server bound to that user.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Request, Response } from "express";
import { prisma } from "wasp/server";

import { wwwAuthenticate } from "./oauthCore";
import { requestOrigin } from "./oauthHttp";
import { authenticateBearer } from "./oauthStore";
import { createRateLimiter } from "./rateLimit";
import { MCP_INSTRUCTIONS, MCP_SERVER_INFO, registerFayaaTools } from "./tools";

const perTokenLimiter = createRateLimiter(120, 60 * 1000);

function jsonRpcError(res: Response, status: number, message: string, code = -32000) {
  res.status(status).json({ jsonrpc: "2.0", error: { code, message }, id: null });
}

export async function mcpEndpoint(req: Request, res: Response, _context?: unknown) {
  const origin = requestOrigin(req);

  if (req.method !== "POST") {
    // Stateless server: no standalone SSE stream and no sessions to delete.
    res.set("Allow", "POST");
    jsonRpcError(res, 405, "Method not allowed. Send JSON-RPC requests with POST.");
    return;
  }

  const header = req.headers.authorization ?? "";
  const token = /^Bearer\s+(.+)$/i.exec(header)?.[1]?.trim();
  const user = token ? await authenticateBearer(prisma, token) : null;
  if (!user) {
    res.set("WWW-Authenticate", wwwAuthenticate(origin, token ? "invalid_token" : undefined));
    jsonRpcError(
      res,
      401,
      token
        ? "Invalid or expired FAYAA token. Reconnect FAYAA in your app."
        : "Sign in to FAYAA: connect with OAuth, or send an API key from app.fayaa.tech/connect as a Bearer token."
    );
    return;
  }

  if (!perTokenLimiter.take(user.tokenId)) {
    jsonRpcError(res, 429, "Too many requests. Slow down and try again in a minute.");
    return;
  }

  const server = new McpServer(MCP_SERVER_INFO, {
    capabilities: { tools: {} },
    instructions: MCP_INSTRUCTIONS,
  });
  registerFayaaTools(server, user);

  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req as any, res as any, req.body);
  } catch (err) {
    console.error("[mcp] request failed", err);
    if (!res.headersSent) jsonRpcError(res, 500, "Internal server error", -32603);
  }
}
