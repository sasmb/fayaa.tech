import { env } from "wasp/server";
import { type CheckoutPricing, USD_PRICING } from "../prices";

/** The currency Flutterwave charges in. Throws rather than guess a naira rate. */
export function getFlutterwavePricing(): CheckoutPricing {
  if (env.FLUTTERWAVE_CURRENCY === "USD") return USD_PRICING;
  if (!env.FLUTTERWAVE_NGN_PER_USD) {
    throw new Error("FLUTTERWAVE_NGN_PER_USD is not set on the server.");
  }
  return { currency: "NGN", perUsd: env.FLUTTERWAVE_NGN_PER_USD };
}
