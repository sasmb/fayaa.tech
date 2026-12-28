import { createHash, timingSafeEqual } from "node:crypto";

/** Constant-time comparison. Never valid while no secret is configured. */
export function isValidHash(
  received: string | undefined,
  secret: string,
): boolean {
  if (!received || !secret) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(received), digest(secret));
}
