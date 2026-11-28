/**
 * Remembers where to send the user after they sign in (for example back to the
 * MCP consent screen), across email login, sign-up and Google's redirect.
 * Only same-site paths are kept, and they expire after 30 minutes.
 */
const KEY = "fayaa.postLoginRedirect";
const TTL_MS = 30 * 60 * 1000;

export function isSafeAppPath(path: unknown): path is string {
  return typeof path === "string" && path.startsWith("/") && !path.startsWith("//") && !path.includes("\\");
}

export function setPostLoginRedirect(path: string): void {
  if (!isSafeAppPath(path)) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ path, at: Date.now() }));
  } catch {
    // storage may be blocked; sign-in still works, it just lands on /studio
  }
}

export function peekPostLoginRedirect(): string | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const { path, at } = JSON.parse(raw) as { path?: unknown; at?: unknown };
    if (!isSafeAppPath(path) || typeof at !== "number" || Date.now() - at > TTL_MS) {
      localStorage.removeItem(KEY);
      return null;
    }
    return path;
  } catch {
    return null;
  }
}

export function takePostLoginRedirect(): string | null {
  const path = peekPostLoginRedirect();
  try {
    localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
  return path;
}
