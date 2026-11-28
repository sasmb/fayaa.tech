import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  authorizationServerMetadata,
  hashSecret,
  isAllowedRedirectUri,
  knownPublicOrigins,
  newSecret,
  originForRequest,
  protectedResourceMetadata,
  redirectUriMatches,
  verifyPkce,
  wwwAuthenticate,
} from "./oauthCore";
import { isSafeAppPath } from "../auth/postLoginRedirect";
import { createRateLimiter } from "./rateLimit";

describe("PKCE", () => {
  const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
  const challenge = createHash("sha256").update(verifier).digest("base64url");

  it("accepts the matching verifier", () => {
    expect(verifyPkce(verifier, challenge)).toBe(true);
  });
  it("rejects a wrong or malformed verifier", () => {
    expect(verifyPkce(verifier.replace("d", "e"), challenge)).toBe(false);
    expect(verifyPkce("short", challenge)).toBe(false);
  });
});

describe("secrets", () => {
  it("are prefixed, random and hashed one way", () => {
    const a = newSecret("fyat_");
    const b = newSecret("fyat_");
    expect(a.startsWith("fyat_")).toBe(true);
    expect(a).not.toBe(b);
    expect(hashSecret(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashSecret(a)).not.toContain(a);
  });
});

describe("redirect URIs", () => {
  it("allows Claude, loopback and app schemes", () => {
    expect(isAllowedRedirectUri("https://claude.ai/api/mcp/auth_callback")).toBe(true);
    expect(isAllowedRedirectUri("http://localhost:6274/oauth/callback")).toBe(true);
    expect(isAllowedRedirectUri("http://127.0.0.1:33418/callback")).toBe(true);
    expect(isAllowedRedirectUri("cursor://anysphere.cursor-retrieval/oauth/callback")).toBe(true);
  });
  it("refuses plain http elsewhere and script schemes", () => {
    expect(isAllowedRedirectUri("http://evil.example/cb")).toBe(false);
    expect(isAllowedRedirectUri("javascript:alert(1)")).toBe(false);
    expect(isAllowedRedirectUri("data:text/html,hi")).toBe(false);
    expect(isAllowedRedirectUri("https://claude.ai/cb#frag")).toBe(false);
    expect(isAllowedRedirectUri("not a url")).toBe(false);
  });
  it("matches exactly, or loopback on any port", () => {
    const reg = ["https://claude.ai/api/mcp/auth_callback", "http://127.0.0.1:5000/cb"];
    expect(redirectUriMatches(reg, "https://claude.ai/api/mcp/auth_callback")).toBe(true);
    expect(redirectUriMatches(reg, "https://claude.ai/api/mcp/other")).toBe(false);
    expect(redirectUriMatches(reg, "http://127.0.0.1:61234/cb")).toBe(true);
    expect(redirectUriMatches(reg, "http://127.0.0.1:61234/other")).toBe(false);
    expect(redirectUriMatches(reg, "http://localhost:61234/cb")).toBe(false);
  });
});

describe("public URLs", () => {
  const known = knownPublicOrigins({
    MCP_PUBLIC_URL: "https://mcp.fayaa.tech",
    serverUrl: "https://fayaa-studio-server.fly.dev",
  });

  it("uses the host the request came in on when it is ours", () => {
    expect(known).toEqual(["https://mcp.fayaa.tech", "https://fayaa-studio-server.fly.dev"]);
    expect(originForRequest("fayaa-studio-server.fly.dev", "https", known)).toBe(
      "https://fayaa-studio-server.fly.dev"
    );
    expect(originForRequest("mcp.fayaa.tech", "https", known)).toBe("https://mcp.fayaa.tech");
  });
  it("never trusts a foreign Host header", () => {
    expect(originForRequest("evil.example", "https", known)).toBe("https://mcp.fayaa.tech");
    expect(originForRequest(undefined, undefined, known)).toBe("https://mcp.fayaa.tech");
  });
  it("advertises matching metadata", () => {
    const as = authorizationServerMetadata("https://mcp.fayaa.tech");
    expect(as.issuer).toBe("https://mcp.fayaa.tech");
    expect(as.code_challenge_methods_supported).toEqual(["S256"]);
    const pr = protectedResourceMetadata("https://mcp.fayaa.tech");
    expect(pr.resource).toBe("https://mcp.fayaa.tech/mcp");
    expect(pr.authorization_servers).toEqual(["https://mcp.fayaa.tech"]);
    expect(wwwAuthenticate("https://mcp.fayaa.tech")).toContain(
      'resource_metadata="https://mcp.fayaa.tech/.well-known/oauth-protected-resource/mcp"'
    );
  });
});

describe("post-login redirect", () => {
  it("only keeps same-site paths", () => {
    expect(isSafeAppPath("/connect/authorize?client_id=x")).toBe(true);
    expect(isSafeAppPath("//evil.example")).toBe(false);
    expect(isSafeAppPath("https://evil.example")).toBe(false);
    expect(isSafeAppPath("/\\evil.example")).toBe(false);
  });
});

describe("rate limiter", () => {
  it("allows up to the limit per window", () => {
    const rl = createRateLimiter(2, 1000);
    expect(rl.take("a", 0)).toBe(true);
    expect(rl.take("a", 1)).toBe(true);
    expect(rl.take("a", 2)).toBe(false);
    expect(rl.take("b", 2)).toBe(true);
    expect(rl.take("a", 1001)).toBe(true);
  });
});
