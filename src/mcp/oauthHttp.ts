/**
 * HTTP endpoints of the FAYAA OAuth 2.1 authorization server used by MCP
 * clients (Claude custom connectors, Claude Code, Cursor, ChatGPT, ...):
 *
 *   GET  /.well-known/oauth-protected-resource[/mcp]   RFC 9728
 *   GET  /.well-known/oauth-authorization-server       RFC 8414
 *   POST /oauth/register                                RFC 7591 (public clients)
 *   GET  /oauth/authorize                               sends the user to the app's consent page
 *   POST /oauth/token                                   authorization_code + PKCE, refresh_token
 *   POST /oauth/revoke                                  RFC 7009
 *
 * The user signs in and approves on the web app (/connect/authorize), which
 * calls the approveMcpAuthorization action to mint the code.
 */
import cors from "cors";
import type { Request, Response } from "express";
import { config, prisma, type MiddlewareConfigFn } from "wasp/server";

import {
  authorizationServerMetadata,
  isAllowedRedirectUri,
  isValidCodeChallenge,
  knownPublicOrigins,
  originForRequest,
  protectedResourceMetadata,
  redirectUriMatches,
} from "./oauthCore";
import {
  exchangeAuthorizationCode,
  findClient,
  OAuthError,
  refreshAccessToken,
  registerClient,
  revokeByToken,
} from "./oauthStore";
import { clientIp, createRateLimiter } from "./rateLimit";

/** The public MCP host. A certificate for it lives on the server's Fly app. */
export const DEFAULT_MCP_PUBLIC_URL = "https://mcp.fayaa.tech";

export function publicOrigins(): string[] {
  return knownPublicOrigins({
    MCP_PUBLIC_URL: process.env.MCP_PUBLIC_URL || DEFAULT_MCP_PUBLIC_URL,
    serverUrl: config.serverUrl,
  });
}

export function requestOrigin(req: Request): string {
  const proto = req.headers["x-forwarded-proto"];
  return originForRequest(
    req.headers.host,
    typeof proto === "string" ? proto : undefined,
    publicOrigins()
  );
}

/**
 * MCP clients call these endpoints from anywhere (and browser-based ones like
 * MCP Inspector need CORS), so open CORS up for /oauth, /.well-known and /mcp.
 * Auth is by bearer token, never cookies, so this exposes nothing.
 */
export const openCorsMiddleware: MiddlewareConfigFn = (middlewareConfig) => {
  middlewareConfig.set(
    "cors",
    cors({
      origin: "*",
      exposedHeaders: ["WWW-Authenticate", "Mcp-Session-Id", "Mcp-Protocol-Version"],
      maxAge: 86400,
    })
  );
  return middlewareConfig;
};
// Wasp wants one named export per apiNamespace.
export const mcpCorsMiddleware: MiddlewareConfigFn = openCorsMiddleware;
export const oauthCorsMiddleware: MiddlewareConfigFn = openCorsMiddleware;
export const wellKnownCorsMiddleware: MiddlewareConfigFn = openCorsMiddleware;

function noStore(res: Response) {
  res.set("Cache-Control", "no-store");
  res.set("Pragma", "no-cache");
}

function sendOAuthError(res: Response, err: unknown) {
  noStore(res);
  if (err instanceof OAuthError) {
    res.status(err.code === "invalid_client" ? 401 : err.status).json({
      error: err.code,
      error_description: err.message,
    });
    return;
  }
  console.error("[mcp-oauth]", err);
  res.status(500).json({ error: "server_error", error_description: "Something went wrong." });
}

export async function oauthProtectedResourceMetadata(req: Request, res: Response, _context?: unknown) {
  res.set("Cache-Control", "public, max-age=3600");
  res.json(protectedResourceMetadata(requestOrigin(req)));
}

export async function oauthAuthorizationServerMetadata(req: Request, res: Response, _context?: unknown) {
  res.set("Cache-Control", "public, max-age=3600");
  res.json(authorizationServerMetadata(requestOrigin(req)));
}

// The same documents at the path-suffixed and OpenID locations some clients try.
export const oauthProtectedResourceMetadataMcp = oauthProtectedResourceMetadata;
export const oauthAuthorizationServerMetadataMcp = oauthAuthorizationServerMetadata;
export const openidConfiguration = oauthAuthorizationServerMetadata;

const registerLimiter = createRateLimiter(30, 60 * 60 * 1000);

export async function oauthRegister(req: Request, res: Response, _context?: unknown) {
  if (!registerLimiter.take(clientIp(req))) {
    res.status(429).json({ error: "too_many_requests", error_description: "Try again later." });
    return;
  }
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const redirectUris = body.redirect_uris;
    if (!Array.isArray(redirectUris) || redirectUris.length === 0 || redirectUris.length > 10) {
      throw new OAuthError("invalid_redirect_uri", "Provide 1 to 10 redirect_uris.");
    }
    for (const uri of redirectUris) {
      if (!isAllowedRedirectUri(uri)) {
        throw new OAuthError(
          "invalid_redirect_uri",
          `Redirect URI not allowed: ${String(uri).slice(0, 200)}. Use https, or http on localhost.`
        );
      }
    }
    const grantTypes = Array.isArray(body.grant_types) ? body.grant_types : ["authorization_code"];
    if (!grantTypes.includes("authorization_code")) {
      throw new OAuthError("invalid_client_metadata", "grant_types must include authorization_code.");
    }
    const str = (v: unknown, max: number) =>
      typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
    const httpsOrNull = (v: unknown) => {
      const s = str(v, 500);
      return s && /^https:\/\//i.test(s) ? s : null;
    };

    const client = await registerClient(prisma, {
      name: str(body.client_name, 120) ?? "MCP client",
      redirectUris: redirectUris as string[],
      clientUri: httpsOrNull(body.client_uri),
      logoUri: httpsOrNull(body.logo_uri),
    });
    noStore(res);
    res.status(201).json({
      client_id: client.id,
      client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
      client_name: client.name,
      redirect_uris: client.redirectUris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: "fayaa",
      ...(client.clientUri ? { client_uri: client.clientUri } : {}),
      ...(client.logoUri ? { logo_uri: client.logoUri } : {}),
    });
  } catch (err) {
    sendOAuthError(res, err);
  }
}

function errorPage(res: Response, message: string) {
  const safe = message.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  res
    .status(400)
    .type("html")
    .send(
      `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>FAYAA connection error</title>` +
        `<body style="font-family:system-ui,sans-serif;background:#0b0b0f;color:#f4f4f5;display:grid;place-items:center;min-height:100vh;margin:0">` +
        `<main style="max-width:28rem;padding:2rem"><h1 style="font-size:1.25rem">Couldn't connect to FAYAA</h1><p style="color:#a1a1aa">${safe}</p>` +
        `<p style="color:#a1a1aa">Remove the connector in your app and add it again. If it keeps happening, contact support from fayaa.tech.</p></main></body>`
    );
}

/**
 * Validates the request, then hands the user to the web app's consent page with
 * the same parameters. Errors that make the redirect URI untrustworthy are shown
 * here; the rest go back to the client per RFC 6749 4.1.2.1.
 */
export async function oauthAuthorize(req: Request, res: Response, _context?: unknown) {
  const q = req.query as Record<string, string | undefined>;
  const client = await findClient(prisma, q.client_id);
  if (!client) {
    errorPage(res, "This app isn't registered with FAYAA (unknown client_id).");
    return;
  }
  const redirectUri = q.redirect_uri ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : undefined);
  if (!redirectUri || !redirectUriMatches(client.redirectUris, redirectUri)) {
    errorPage(res, "The redirect address doesn't match what this app registered.");
    return;
  }

  const back = (error: string, description: string) => {
    const url = new URL(redirectUri);
    url.searchParams.set("error", error);
    url.searchParams.set("error_description", description);
    if (q.state) url.searchParams.set("state", q.state);
    res.redirect(302, url.toString());
  };
  if (q.response_type !== "code") {
    back("unsupported_response_type", "Only response_type=code is supported.");
    return;
  }
  if (!isValidCodeChallenge(q.code_challenge) || (q.code_challenge_method ?? "plain") !== "S256") {
    back("invalid_request", "PKCE with code_challenge_method=S256 is required.");
    return;
  }

  const consent = new URL(`${config.frontendUrl}/connect/authorize`);
  consent.searchParams.set("client_id", client.id);
  consent.searchParams.set("redirect_uri", redirectUri);
  consent.searchParams.set("code_challenge", q.code_challenge);
  if (q.state) consent.searchParams.set("state", q.state);
  if (q.resource) consent.searchParams.set("resource", q.resource);
  res.redirect(302, consent.toString());
}

const tokenLimiter = createRateLimiter(120, 60 * 1000);

export async function oauthToken(req: Request, res: Response, _context?: unknown) {
  if (!tokenLimiter.take(clientIp(req))) {
    res.status(429).json({ error: "too_many_requests", error_description: "Try again later." });
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  try {
    let tokens;
    if (body.grant_type === "authorization_code") {
      tokens = await exchangeAuthorizationCode(prisma, {
        code: body.code,
        clientId: body.client_id,
        redirectUri: body.redirect_uri,
        codeVerifier: body.code_verifier,
      });
    } else if (body.grant_type === "refresh_token") {
      tokens = await refreshAccessToken(prisma, {
        refreshToken: body.refresh_token,
        clientId: body.client_id,
      });
    } else {
      throw new OAuthError(
        "unsupported_grant_type",
        "grant_type must be authorization_code or refresh_token."
      );
    }
    noStore(res);
    res.json(tokens);
  } catch (err) {
    sendOAuthError(res, err);
  }
}

export async function oauthRevoke(req: Request, res: Response, _context?: unknown) {
  const body = (req.body ?? {}) as Record<string, unknown>;
  try {
    await revokeByToken(prisma, body.token);
    noStore(res);
    res.status(200).json({});
  } catch (err) {
    sendOAuthError(res, err);
  }
}
