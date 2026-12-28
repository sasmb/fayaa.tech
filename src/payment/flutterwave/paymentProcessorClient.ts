import type { PaymentProcessorClient } from "../paymentProcessorClient";
import { redirectToCheckout } from "../redirectToCheckout";

export const flutterwavePaymentProcessorClient: PaymentProcessorClient = {
  id: "flutterwave",
  openCheckout: redirectToCheckout,
};
