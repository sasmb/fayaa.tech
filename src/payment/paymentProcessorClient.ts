import type { CheckoutSession, PaymentProcessorId } from "./paymentProcessor";
import { flutterwavePaymentProcessorClient } from "./flutterwave/paymentProcessorClient";
import { paddlePaymentProcessorClient } from "./paddle/paymentProcessorClient";
import { stripePaymentProcessorClient } from "./stripe/paymentProcessorClient";

/**
 * The client-side part of a payment processor, which opens the checkout
 * session created by the server-side payment processor.
 */
export interface PaymentProcessorClient {
  id: PaymentProcessorId;
  openCheckout: (session: CheckoutSession) => Promise<void>;
}

const clients: PaymentProcessorClient[] = [
  stripePaymentProcessorClient,
  flutterwavePaymentProcessorClient,
  paddlePaymentProcessorClient,
];

/** The client for the processor that created the checkout session (the server picks it). */
export function getPaymentProcessorClient(
  id: PaymentProcessorId,
): PaymentProcessorClient {
  const client = clients.find((c) => c.id === id);
  if (!client) throw new Error(`Unsupported payment provider: ${id}`);
  return client;
}
