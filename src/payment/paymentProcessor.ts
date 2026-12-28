import { PrismaClient } from "@prisma/client";
import { env } from "wasp/server";
import { User } from "wasp/entities";
import type { MiddlewareConfigFn } from "wasp/server";
import type { PaymentsWebhook } from "wasp/server/api";
import type { PaymentPlan } from "./plans";
import { flutterwavePaymentProcessor } from "./flutterwave/paymentProcessor";
import { paddlePaymentProcessor } from "./paddle/paymentProcessor";
import { stripePaymentProcessor } from "./stripe/paymentProcessor";

export interface CreateCheckoutSessionArgs {
  userId: User["id"];
  userEmail: NonNullable<User["email"]>;
  paymentPlan: PaymentPlan;
  prismaUserDelegate: PrismaClient["user"];
}

export interface FetchCustomerPortalUrlArgs {
  userId: User["id"];
  prismaUserDelegate: PrismaClient["user"];
}

/**
 * Payment processors either redirect the user to a hosted checkout page,
 * or open the checkout within the page itself (e.g. an overlay).
 */
export type CheckoutSession =
  | { kind: "redirect"; id: string; url: string }
  | { kind: "inPage"; id: string; customerId?: string };

export type PaymentProcessorId = "stripe" | "lemonsqueezy" | "polar" | "paddle" | "flutterwave";

export interface PaymentProcessor {
  id: PaymentProcessorId;
  createCheckoutSession: (
    args: CreateCheckoutSessionArgs,
  ) => Promise<{ session: CheckoutSession }>;
  fetchCustomerPortalUrl: (
    args: FetchCustomerPortalUrlArgs,
  ) => Promise<string | null>;
  webhook: PaymentsWebhook;
  webhookMiddlewareConfigFn: MiddlewareConfigFn;
  fetchTotalRevenue: () => Promise<number>;
}

/**
 * The processor that takes new purchases, chosen with the PAYMENT_PROVIDER env
 * var. Webhooks from every provider keep working whichever one is active, so
 * existing Stripe subscriptions still renew after a switch to Flutterwave.
 */
export const paymentProcessor: PaymentProcessor =
  env.PAYMENT_PROVIDER === "flutterwave"
    ? flutterwavePaymentProcessor
    : stripePaymentProcessor;
export { paddlePaymentProcessor, stripePaymentProcessor };
