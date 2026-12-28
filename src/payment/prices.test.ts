import { describe, expect, it } from "vitest";
import { PaymentPlanId } from "./plans";
import {
  type CheckoutPricing,
  formatLocalPrice,
  formatPricePer100Credits,
  getCheckoutOffer,
  localPrice,
  USD_PRICING,
} from "./prices";

const NGN: CheckoutPricing = { currency: "NGN", perUsd: 1500 };

describe("checkout prices", () => {
  it("keeps dollar prices as listed", () => {
    expect(getCheckoutOffer(PaymentPlanId.CreditsStarter, USD_PRICING)).toEqual(
      { amount: 12, interval: null, credits: 360 },
    );
    expect(formatLocalPrice(49, USD_PRICING)).toBe("$49");
    expect(formatPricePer100Credits(USD_PRICING)).toBe("$3.33");
  });

  it("converts to naira, rounding up to the next 100", () => {
    expect(localPrice(12, NGN)).toBe(18000);
    expect(localPrice(49, { currency: "NGN", perUsd: 1501.5 })).toBe(73600);
    expect(formatLocalPrice(49, NGN)).toBe("₦73,500");
    expect(formatPricePer100Credits(NGN)).toBe("₦5,000");
  });

  it("does not round an exact price up because of float noise", () => {
    expect(localPrice(100, { currency: "NGN", perUsd: 1.1 * 1000 })).toBe(
      110000,
    );
  });

  it("charges annual plans 12 displayed months and grants 12 months of credits", () => {
    expect(getCheckoutOffer(PaymentPlanId.PlusAnnual, NGN)).toEqual({
      amount: 58500 * 12,
      interval: "yearly",
      credits: 1170 * 12,
    });
  });

  it("doesn't sell legacy plans", () => {
    expect(getCheckoutOffer(PaymentPlanId.Hobby, NGN)).toBeNull();
    expect(getCheckoutOffer(PaymentPlanId.Credits10, NGN)).toBeNull();
  });
});
