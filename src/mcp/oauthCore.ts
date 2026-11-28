/**
 * Pure OAuth helpers for the FAYAA MCP server: token generation and hashing,
 * PKCE checks, redirect URI rules and the public URLs the server advertises.
 * No database or Wasp imports, so it is easy to test.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/** The only scope FAYAA issues: use the account's credits and videos. */
export const MCP_SCOPE = "fayaa";

export const ACCESS_TOKEN_TTL_SEC = 60 * 60; // 1 hour
export const REFRESH_TOKEN_TTL_SEC = 90 * 24 * 60 * 60; // 90 days
export const AUTH_CODE_TTL_SEC = 5 * 60; // 5 minutes

export const TOKEN_PREFIX = {
  access: "fyat_",
  refresh: "fyrt_",
  apiKey: "fyak_",
  code: "fyac_",
} as const;

export function newSecret(prefix: string): string {
  return prefix + randomBytes(32).toString("base64url");
}

export function hashSecret(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}

/** RFC 7636 S256: base64url(sha256(verifier)) must equal the stored challenge. */
export function verifyPkce(verifier: string, challenge: string): boolean {
  if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) return false;
  const expected = createHash("sha256").update(verifier, "ascii").digest("base64url");
  const a = Buffer.from(expected);
  const b = Buffer.from(challenge);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function isValidCodeChallenge(challenge: unknown): challenge is string {
  return typeof challenge === "string" && /^[A-Za-z0-9\-_]{43,128}$/.test(challenge);
}

/**
 * Redirect URIs a client may register. https anywhere; plain http only for
 * loopback (local apps like Claude Code, Cursor and MCP Inspector); and
 * private-use app schemes such as cursor:// or vscode://. Script and data
 * schemes are refused.
 */
export function isAllowedRedirectUri(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 2000) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.hash) return false;
  const scheme = url.protocol.replace(/:$/, "").toLowerCase();
  if (scheme === "https") return Boolean(url.hostname);
  if (scheme === "http") {
    const host = url.hostname.replace(/^\[|\]$/g, "");
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  }
  const blocked = ["javascript", "data", "file", "vbscript", "blob", "about", "ftp", "ws", "wss"];
  return /^[a-z][a-z0-9+.-]*$/.test(scheme) && !blocked.includes(scheme);
}

/**
 * Loopback redirect URIs may use any port (RFC 8252 section 7.3), because
 * native apps pick a free port at run time.
 */
export function redirectUriMatches(registered: string[], candidate: string): boolean {
  if (registered.includes(candidate)) return true;
  let c: URL;
  try {
    c = new URL(candidate);
  } catch {
    return false;
  }
  if (c.protocol !== "http:") return false;
  const host = c.hostname.replace(/^\[|\]$/g, "");
  if (!["localhost", "127.0.0.1", "::1"].includes(host)) return false;
  return registered.some((r) => {
    try {
      const u = new URL(r);
      return (
        u.protocol === c.protocol &&
        u.hostname === c.hostname &&
        u.pathname === c.pathname &&
        u.search === c.search
      );
    } catch {
      return false;
    }
  });
}

export function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

/**
 * The public origins this server answers MCP on. The first is the default
 * (MCP_PUBLIC_URL, e.g. https://mcp.fayaa.tech); the Wasp server URL also
 * works, so the connector keeps working on the fly.dev host.
 */
export function knownPublicOrigins(env: {
  MCP_PUBLIC_URL?: string;
  serverUrl: string;
}): string[] {
  const out: string[] = [];
  for (const raw of [env.MCP_PUBLIC_URL, env.serverUrl]) {
    if (!raw) continue;
    try {
      const origin = new URL(raw).origin;
      if (!out.includes(origin)) out.push(origin);
    } catch {
      // ignore a malformed value
    }
  }
  return out;
}

/**
 * Picks the origin a request came in on when it is one of ours, so metadata
 * always matches the URL the client used. Falls back to the default origin.
 */
export function originForRequest(
  hostHeader: string | undefined,
  forwardedProto: string | undefined,
  known: string[]
): string {
  const fallback = known[0] ?? "http://localhost:3001";
  if (!hostHeader) return fallback;
  const host = hostHeader.split(",")[0]!.trim().toLowerCase();
  const match = known.find((o) => new URL(o).host.toLowerCase() === host);
  if (match) return match;
  // Local development: http://localhost:3001 and friends.
  if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) {
    const proto = (forwardedProto ?? "http").split(",")[0]!.trim();
    return `${proto === "https" ? "https" : "http"}://${host}`;
  }
  return fallback;
}

export function authorizationServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    revocation_endpoint: `${origin}/oauth/revoke`,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    scopes_supported: [MCP_SCOPE],
    service_documentation: "https://fayaa.tech/mcp",
  };
}

export function protectedResourceMetadata(origin: string) {
  return {
    resource: `${origin}/mcp`,
    authorization_servers: [origin],
    scopes_supported: [MCP_SCOPE],
    bearer_methods_supported: ["header"],
    resource_name: "FAYAA",
    resource_documentation: "https://fayaa.tech/mcp",
  };
}

export function wwwAuthenticate(origin: string, error?: "invalid_token"): string {
  const parts = [`resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`];
  if (error) parts.push(`error="${error}"`);
  return `Bearer ${parts.join(", ")}`;
}
