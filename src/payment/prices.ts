import { PaymentPlanId, paymentPlans } from "./plans";

/** What the customer pays in. `perUsd` is 1 for USD, or the naira charged per dollar. */
export type CheckoutPricing = {
  currency: "USD" | "NGN";
  perUsd: number;
};

export const USD_PRICING: CheckoutPricing = { currency: "USD", perUsd: 1 };

/** List prices in US dollars. Annual plans are the monthly figure, billed 12 at a time. */
const LIST_PRICES: Partial<
  Record<PaymentPlanId, { usd: number; months: 1 | 12 | null }>
> = {
  [PaymentPlanId.PlusMonthly]: { usd: 49, months: 1 },
  [PaymentPlanId.PlusAnnual]: { usd: 39, months: 12 },
  [PaymentPlanId.UltraMonthly]: { usd: 129, months: 1 },
  [PaymentPlanId.UltraAnnual]: { usd: 109, months: 12 },
  [PaymentPlanId.CreditsStarter]: { usd: 12, months: null },
  [PaymentPlanId.CreditsCreator]: { usd: 39, months: null },
  [PaymentPlanId.CreditsStudio]: { usd: 89, months: null },
};

const NGN_ROUNDING = 100;

/** Converts a dollar list price; naira prices round up to the next 100. */
export function localPrice(usd: number, pricing: CheckoutPricing): number {
  if (pricing.currency === "USD") return usd;
  // toFixed drops float noise, so an exact multiple is not pushed up a step.
  const hundreds = Number(((usd * pricing.perUsd) / NGN_ROUNDING).toFixed(6));
  return Math.ceil(hundreds) * NGN_ROUNDING;
}

export function formatLocalPrice(
  usd: number,
  pricing: CheckoutPricing,
): string {
  const symbol = pricing.currency === "NGN" ? "₦" : "$";
  return `${symbol}${localPrice(usd, pricing).toLocaleString("en-US")}`;
}

/** "$3.33" or "₦5,000": the price of 100 credits. Every pack sells at 30 credits per dollar. */
export function formatPricePer100Credits(pricing: CheckoutPricing): string {
  const value = (100 / 30) * pricing.perUsd;
  return pricing.currency === "NGN"
    ? `₦${Math.round(value).toLocaleString("en-US")}`
    : `$${value.toFixed(2)}`;
}

export interface CheckoutOffer {
  /** Whole currency units charged now (a full year for annual plans). */
  amount: number;
  interval: "monthly" | "yearly" | null;
  /** Credits one payment buys. An annual payment buys all 12 months' credits. */
  credits: number;
}

/** Null for legacy plan ids that are no longer sold. */
export function getCheckoutOffer(
  planId: PaymentPlanId,
  pricing: CheckoutPricing,
): CheckoutOffer | null {
  const listPrice = LIST_PRICES[planId];
  if (!listPrice) return null;
  const months = listPrice.months ?? 1;
  return {
    amount: localPrice(listPrice.usd, pricing) * months,
    interval:
      listPrice.months === 12
        ? "yearly"
        : listPrice.months === 1
          ? "monthly"
          : null,
    credits: creditsPerPayment(planId),
  };
}

export function creditsPerPayment(planId: PaymentPlanId): number {
  const plan = paymentPlans[planId];
  if (plan.effect.kind === "credits") return plan.effect.amount;
  const monthly = "monthlyCredits" in plan ? plan.monthlyCredits : 0;
  return monthly * (LIST_PRICES[planId]?.months ?? 1);
}
