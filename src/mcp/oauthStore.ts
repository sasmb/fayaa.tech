/**
 * Database side of the FAYAA MCP OAuth server. Every function takes the
 * Prisma client so the same code runs in the HTTP handlers, Wasp operations
 * and tests.
 */
import type { PrismaClient } from "@prisma/client";

import {
  ACCESS_TOKEN_TTL_SEC,
  AUTH_CODE_TTL_SEC,
  hashSecret,
  MCP_SCOPE,
  newSecret,
  REFRESH_TOKEN_TTL_SEC,
  TOKEN_PREFIX,
  verifyPkce,
} from "./oauthCore";

type Db = Pick<
  PrismaClient,
  "mcpOAuthClient" | "mcpAuthorizationCode" | "mcpToken" | "user" | "$transaction"
>;

export class OAuthError extends Error {
  constructor(
    public readonly code:
      | "invalid_request"
      | "invalid_client"
      | "invalid_grant"
      | "unsupported_grant_type"
      | "invalid_client_metadata"
      | "invalid_redirect_uri"
      | "access_denied",
    message: string,
    public readonly status = 400
  ) {
    super(message);
  }
}

export interface IssuedTokens {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
}

export const MAX_ACTIVE_API_KEYS = 10;

export async function registerClient(
  db: Db,
  input: { name: string; redirectUris: string[]; clientUri?: string | null; logoUri?: string | null }
) {
  return db.mcpOAuthClient.create({
    data: {
      name: input.name.slice(0, 120) || "MCP client",
      redirectUris: input.redirectUris,
      clientUri: input.clientUri ?? null,
      logoUri: input.logoUri ?? null,
    },
  });
}

export async function findClient(db: Db, clientId: unknown) {
  if (typeof clientId !== "string" || !/^[0-9a-f-]{36}$/i.test(clientId)) return null;
  return db.mcpOAuthClient.findUnique({ where: { id: clientId } });
}

export async function createAuthorizationCode(
  db: Db,
  input: {
    clientId: string;
    userId: string;
    redirectUri: string;
    codeChallenge: string;
    resource?: string | null;
  }
): Promise<string> {
  const code = newSecret(TOKEN_PREFIX.code);
  await db.mcpAuthorizationCode.create({
    data: {
      codeHash: hashSecret(code),
      clientId: input.clientId,
      userId: input.userId,
      redirectUri: input.redirectUri,
      codeChallenge: input.codeChallenge,
      scope: MCP_SCOPE,
      resource: input.resource ?? null,
      expiresAt: new Date(Date.now() + AUTH_CODE_TTL_SEC * 1000),
    },
  });
  return code;
}

function issue(now = Date.now()) {
  const accessToken = newSecret(TOKEN_PREFIX.access);
  const refreshToken = newSecret(TOKEN_PREFIX.refresh);
  return {
    accessToken,
    refreshToken,
    data: {
      accessTokenHash: hashSecret(accessToken),
      accessExpiresAt: new Date(now + ACCESS_TOKEN_TTL_SEC * 1000),
      refreshTokenHash: hashSecret(refreshToken),
      refreshExpiresAt: new Date(now + REFRESH_TOKEN_TTL_SEC * 1000),
    },
  };
}

function tokenResponse(accessToken: string, refreshToken: string): IssuedTokens {
  return {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_TTL_SEC,
    refresh_token: refreshToken,
    scope: MCP_SCOPE,
  };
}

export async function exchangeAuthorizationCode(
  db: Db,
  input: { code: unknown; clientId: unknown; redirectUri: unknown; codeVerifier: unknown }
): Promise<IssuedTokens> {
  if (typeof input.code !== "string" || typeof input.codeVerifier !== "string") {
    throw new OAuthError("invalid_request", "code and code_verifier are required.");
  }
  const row = await db.mcpAuthorizationCode.findUnique({
    where: { codeHash: hashSecret(input.code) },
    include: { client: true },
  });
  if (!row || row.expiresAt.getTime() < Date.now()) {
    throw new OAuthError("invalid_grant", "The authorization code is invalid or expired.");
  }
  if (typeof input.clientId === "string" && input.clientId !== row.clientId) {
    throw new OAuthError("invalid_grant", "The code was issued to another client.");
  }
  if (typeof input.redirectUri === "string" && input.redirectUri !== row.redirectUri) {
    throw new OAuthError("invalid_grant", "redirect_uri does not match the authorization request.");
  }
  if (!verifyPkce(input.codeVerifier, row.codeChallenge)) {
    throw new OAuthError("invalid_grant", "PKCE verification failed.");
  }
  // One use only: a second redemption of the same code fails here.
  const { count } = await db.mcpAuthorizationCode.updateMany({
    where: { id: row.id, usedAt: null },
    data: { usedAt: new Date() },
  });
  if (count === 0) {
    throw new OAuthError("invalid_grant", "The authorization code was already used.");
  }

  const t = issue();
  await db.mcpToken.create({
    data: {
      kind: "oauth",
      label: row.client.name,
      userId: row.userId,
      clientId: row.clientId,
      scope: row.scope,
      ...t.data,
    },
  });
  return tokenResponse(t.accessToken, t.refreshToken);
}

export async function refreshAccessToken(
  db: Db,
  input: { refreshToken: unknown; clientId: unknown }
): Promise<IssuedTokens> {
  if (typeof input.refreshToken !== "string") {
    throw new OAuthError("invalid_request", "refresh_token is required.");
  }
  const row = await db.mcpToken.findUnique({
    where: { refreshTokenHash: hashSecret(input.refreshToken) },
  });
  if (
    !row ||
    row.revokedAt ||
    !row.refreshExpiresAt ||
    row.refreshExpiresAt.getTime() < Date.now()
  ) {
    throw new OAuthError("invalid_grant", "The refresh token is invalid or expired.");
  }
  if (typeof input.clientId === "string" && row.clientId && input.clientId !== row.clientId) {
    throw new OAuthError("invalid_grant", "The refresh token was issued to another client.");
  }
  // Rotate: the old refresh token stops working as soon as the new one exists.
  const t = issue();
  const { count } = await db.mcpToken.updateMany({
    where: { id: row.id, refreshTokenHash: row.refreshTokenHash, revokedAt: null },
    data: t.data,
  });
  if (count === 0) {
    throw new OAuthError("invalid_grant", "The refresh token was already used.");
  }
  return tokenResponse(t.accessToken, t.refreshToken);
}

export interface McpAuthUser {
  tokenId: string;
  userId: string;
  isAdmin: boolean;
  email: string | null;
}

/** Resolves a bearer access token or API key to its user, or null. */
export async function authenticateBearer(db: Db, token: string): Promise<McpAuthUser | null> {
  if (!token.startsWith(TOKEN_PREFIX.access) && !token.startsWith(TOKEN_PREFIX.apiKey)) {
    return null;
  }
  const row = await db.mcpToken.findUnique({
    where: { accessTokenHash: hashSecret(token) },
    include: { user: { select: { id: true, isAdmin: true, email: true } } },
  });
  if (!row || row.revokedAt) return null;
  if (row.accessExpiresAt && row.accessExpiresAt.getTime() < Date.now()) return null;

  // Throttle the write to once a minute per token.
  if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000) {
    await db.mcpToken
      .update({ where: { id: row.id }, data: { lastUsedAt: new Date() } })
      .catch(() => {});
  }
  return {
    tokenId: row.id,
    userId: row.user.id,
    isAdmin: Boolean(row.user.isAdmin),
    email: row.user.email ?? null,
  };
}

/** RFC 7009: revoking an unknown token is not an error. */
export async function revokeByToken(db: Db, token: unknown): Promise<void> {
  if (typeof token !== "string" || !token) return;
  const hash = hashSecret(token);
  await db.mcpToken.updateMany({
    where: {
      revokedAt: null,
      OR: [{ accessTokenHash: hash }, { refreshTokenHash: hash }],
    },
    data: { revokedAt: new Date() },
  });
}

export async function createApiKey(db: Db, userId: string, label: string): Promise<string> {
  const active = await db.mcpToken.count({
    where: { userId, kind: "api_key", revokedAt: null },
  });
  if (active >= MAX_ACTIVE_API_KEYS) {
    throw new OAuthError(
      "invalid_request",
      `You can have up to ${MAX_ACTIVE_API_KEYS} API keys. Revoke one first.`
    );
  }
  const key = newSecret(TOKEN_PREFIX.apiKey);
  await db.mcpToken.create({
    data: {
      kind: "api_key",
      label: label.trim().slice(0, 80) || "API key",
      userId,
      scope: MCP_SCOPE,
      accessTokenHash: hashSecret(key),
    },
  });
  return key;
}

export interface McpConnection {
  id: string;
  kind: string;
  label: string;
  createdAt: Date;
  lastUsedAt: Date | null;
}

/** Active connections: API keys, and OAuth grants whose refresh token still works. */
export async function listConnections(db: Db, userId: string): Promise<McpConnection[]> {
  const rows = await db.mcpToken.findMany({
    where: {
      userId,
      revokedAt: null,
      OR: [{ kind: "api_key" }, { refreshExpiresAt: { gt: new Date() } }],
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, kind: true, label: true, createdAt: true, lastUsedAt: true },
  });
  return rows;
}

export async function revokeConnection(db: Db, userId: string, id: string): Promise<boolean> {
  const { count } = await db.mcpToken.updateMany({
    where: { id, userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return count > 0;
}
