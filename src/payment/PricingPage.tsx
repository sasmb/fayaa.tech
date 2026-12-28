import { getCheckoutPricing, useQuery } from "wasp/client/operations";
import { useDarkSurface } from "../client/design";
import { MarketingFooter } from "../landing-page/components/marketing/MarketingFooter";
import {
  StudioSubscriptionPanel,
  getVisiblePricingOffers,
} from "../video-studio/hf/components/studio/subscription-panel";
import { PaymentPlanId, prettyPaymentPlanName } from "./plans";
import { buildPricingOfferCatalog } from "./pricingSchema";

interface PaymentPlanCard {
  name: string;
  price: string;
  description: string;
  features: string[];
}

export const paymentPlanCards: Partial<Record<PaymentPlanId, PaymentPlanCard>> = {
  [PaymentPlanId.Hobby]: {
    name: prettyPaymentPlanName(PaymentPlanId.Hobby),
    price: "$49",
    description: "For active video creators, choreographers & UGC marketers",
    features: [
      "1,470 Monthly Credits ($49/mo)",
      "Full Genjutsu Light & Pro access",
      "Up to 4 Reference Images (Face & Garment lock)",
      "4 Concurrent GPU generation slots",
      "FAYAA MCP for Claude, ChatGPT & Cursor",
      "Full commercial usage rights",
    ],
  },
  [PaymentPlanId.Pro]: {
    name: prettyPaymentPlanName(PaymentPlanId.Pro),
    price: "$129",
    description: "For viral studios, agencies & high-volume production",
    features: [
      "3,900 Monthly Credits ($129/mo)",
      "8 Concurrent GPU generation slots",
      "Ultra-priority GPU queue (instant dispatch)",
      "Full Genjutsu Light & Pro Master Recast",
      "FAYAA MCP for Claude, ChatGPT & Cursor",
      "Full commercial monetization license",
    ],
  },
  [PaymentPlanId.Credits10]: {
    name: prettyPaymentPlanName(PaymentPlanId.Credits10),
    price: "$12",
    description: "Instant top-up credits with zero subscription commitment",
    features: [
      "360 Instant Creation Credits",
      "No recurring commitment — pay as you go",
      "Credits never expire with an active account",
      "Usable across FAYAA Genjutsu Web Studio",
    ],
  },
};

export function PricingPage() {
  useDarkSurface();
  const { data: pricing } = useQuery(getCheckoutPricing);
  const offers = getVisiblePricingOffers(pricing);

  return (
    <div className="min-h-dvh bg-fy-ink text-fy-text antialiased">
      <script type="application/ld+json">
        {JSON.stringify(buildPricingOfferCatalog(offers))}
      </script>
      <div className="relative">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-32 left-1/2 h-[420px] w-[900px] -translate-x-1/2 rounded-full bg-fy-accent/15 blur-[140px]"
        />
        <div className="relative">
          <StudioSubscriptionPanel />
        </div>
      </div>
      <MarketingFooter />
    </div>
  );
}
