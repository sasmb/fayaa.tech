/** Lower-cases, and drops the "ravesb_<hash>_" prefix Flutterwave adds in test mode. */
export function normalizeEmail(email: string | null | undefined): string {
  return (email ?? "")
    .trim()
    .toLowerCase()
    .replace(/^ravesb_[0-9a-z]+_/, "");
}
