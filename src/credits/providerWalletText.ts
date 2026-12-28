/**
 * Higgsfield reports an empty PLATFORM wallet (the owner's API balance) with the
 * same words it would use for a user: "Your credit balance is too low...". Shown
 * as-is, customers think their own FAYAA credits ran out. These helpers spot that
 * message and replace it. Client-safe (no server imports).
 */

const WALLET_PATTERNS = [
  /credit balance is too low/i,
  /insufficient (credits|balance|funds)/i,
  /not enough (credits|balance)/i,
  /top up your balance/i,
  /payment required/i,
];

export function isProviderWalletMessage(text: unknown): boolean {
  return typeof text === "string" && WALLET_PATTERNS.some((re) => re.test(text));
}

export const PROVIDER_WALLET_USER_MESSAGE =
  "Our render provider is briefly out of capacity, so this render could not run. Your credits were refunded in full. Please try again in a few minutes.";

/** Replaces a provider-wallet error with the customer-facing message; leaves others alone. */
export function customerFacingError(text: string): string {
  return isProviderWalletMessage(text) ? PROVIDER_WALLET_USER_MESSAGE : text;
}
