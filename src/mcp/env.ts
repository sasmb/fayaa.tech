import * as z from "zod";

/** FAYAA MCP server (src/mcp). Both are optional. */
export const mcpServerEnvSchema = z.object({
  /** Public origin of the MCP server, e.g. https://mcp.fayaa.tech. Defaults to https://mcp.fayaa.tech; WASP_SERVER_URL always works too. */
  MCP_PUBLIC_URL: z.string().url().optional(),
});

export const mcpClientEnvSchema = z.object({
  /** MCP URL shown on /connect, e.g. https://mcp.fayaa.tech/mcp. Defaults to https://mcp.fayaa.tech/mcp (the local server in development). */
  REACT_APP_MCP_URL: z.string().url().optional(),
});
