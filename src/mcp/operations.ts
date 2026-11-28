/**
 * Wasp operations behind the /connect pages: the OAuth consent screen, API
 * keys, and the list of apps connected to the user's FAYAA account.
 */
import { HttpError, prisma } from "wasp/server";

import { isValidCodeChallenge, redirectUriMatches } from "./oauthCore";
import {
  createApiKey,
  createAuthorizationCode,
  findClient,
  listConnections,
  OAuthError,
  revokeConnection,
  type McpConnection,
} from "./oauthStore";

type Ctx = { user?: { id: string } | null };

function requireUser(context: Ctx): string {
  if (!context.user?.id) throw new HttpError(401, "Sign in to FAYAA first.");
  return context.user.id;
}

export interface AuthorizationRequestInput {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state?: string;
  resource?: string;
}

export interface AuthorizationRequestInfo {
  clientName: string;
  clientUri: string | null;
  logoUri: string | null;
  redirectHost: string;
  redirectUri: string;
}

async function validateRequest(args: AuthorizationRequestInput) {
  const client = await findClient(prisma, args?.clientId);
  if (!client) throw new HttpError(400, "This app isn't registered with FAYAA.");
  if (typeof args.redirectUri !== "string" || !redirectUriMatches(client.redirectUris, args.redirectUri)) {
    throw new HttpError(400, "The redirect address doesn't match what this app registered.");
  }
  if (!isValidCodeChallenge(args.codeChallenge)) {
    throw new HttpError(400, "The connection request is missing its PKCE challenge.");
  }
  return client;
}

function withParams(redirectUri: string, params: Record<string, string | undefined>): string {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v) url.searchParams.set(k, v);
  return url.toString();
}

/** What the consent screen shows. Public, so it can render before sign-in. */
export const getMcpAuthorizationRequest = async (
  args: AuthorizationRequestInput,
  _context: Ctx
): Promise<AuthorizationRequestInfo> => {
  const client = await validateRequest(args);
  const redirect = new URL(args.redirectUri);
  return {
    clientName: client.name,
    clientUri: client.clientUri,
    logoUri: client.logoUri,
    redirectHost: redirect.protocol.startsWith("http") ? redirect.host : `${redirect.protocol}//`,
    redirectUri: args.redirectUri,
  };
};

export const approveMcpAuthorization = async (
  args: AuthorizationRequestInput,
  context: Ctx
): Promise<{ redirectUrl: string }> => {
  const userId = requireUser(context);
  const client = await validateRequest(args);
  const code = await createAuthorizationCode(prisma, {
    clientId: client.id,
    userId,
    redirectUri: args.redirectUri,
    codeChallenge: args.codeChallenge,
    resource: typeof args.resource === "string" ? args.resource.slice(0, 500) : null,
  });
  return { redirectUrl: withParams(args.redirectUri, { code, state: args.state }) };
};

export const denyMcpAuthorization = async (
  args: AuthorizationRequestInput,
  _context: Ctx
): Promise<{ redirectUrl: string }> => {
  await validateRequest(args);
  return {
    redirectUrl: withParams(args.redirectUri, {
      error: "access_denied",
      error_description: "The user declined to connect FAYAA.",
      state: args.state,
    }),
  };
};

export const getMcpConnections = async (_args: void, context: Ctx): Promise<McpConnection[]> => {
  return listConnections(prisma, requireUser(context));
};

export const createMcpApiKey = async (
  args: { label?: string },
  context: Ctx
): Promise<{ apiKey: string }> => {
  const userId = requireUser(context);
  try {
    return { apiKey: await createApiKey(prisma, userId, String(args?.label ?? "")) };
  } catch (err) {
    if (err instanceof OAuthError) throw new HttpError(400, err.message);
    throw err;
  }
};

export const revokeMcpConnection = async (
  args: { id: string },
  context: Ctx
): Promise<{ revoked: boolean }> => {
  const userId = requireUser(context);
  if (typeof args?.id !== "string") throw new HttpError(400, "Missing connection id.");
  return { revoked: await revokeConnection(prisma, userId, args.id) };
};
