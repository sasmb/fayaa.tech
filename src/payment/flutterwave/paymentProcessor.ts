import { randomUUID } from "node:crypto";
import { routes } from "wasp/client/router";
import { config, env, HttpError, prisma } from "wasp/server";
import type { PaymentProcessor } from "../paymentProcessor";
import { prettyPaymentPlanName, SubscriptionStatus } from "../plans";
import { getCheckoutOffer } from "../prices";
import { stripePaymentProcessor } from "../stripe/paymentProcessor";
import { flutterwaveApi } from "./flutterwaveApi";
import { getFlutterwavePricing } from "./pricing";
import { flutterwaveMiddlewareConfigFn, flutterwaveWebhook } from "./webhook";

export const flutterwavePaymentProcessor: PaymentProcessor = {
  id: "flutterwave",
  createCheckoutSession: async ({
    userId,
    userEmail,
    paymentPlan,
    prismaUserDelegate,
  }) => {
    if (!env.FLUTTERWAVE_SECRET_HASH) {
      // Without it webhooks are refused, so payments could go ungranted.
      throw new Error("FLUTTERWAVE_SECRET_HASH is not set on the server.");
    }
    const pricing = getFlutterwavePricing();
    const offer = getCheckoutOffer(paymentPlan.id, pricing);
    if (!offer) throw new HttpError(400, "This plan is no longer sold.");

    if (offer.interval) {
      const user = await prismaUserDelegate.findUniqueOrThrow({
        where: { id: userId },
        select: { subscriptionStatus: true },
      });
      // A second subscription would bill the customer twice.
      if (
        user.subscriptionStatus === SubscriptionStatus.Active ||
        user.subscriptionStatus === SubscriptionStatus.PastDue
      ) {
        throw new HttpError(
          400,
          "You already have an active plan. Cancel it on your account page first, then choose the new one. Your credits stay.",
        );
      }
    }

    const name = prettyPaymentPlanName(paymentPlan.id);
    const email = userEmail.trim().toLowerCase();
    const flutterwavePlanId = offer.interval
      ? await flutterwaveApi.ensurePlan({
          name,
          amount: offer.amount,
          currency: pricing.currency,
          interval: offer.interval,
        })
      : undefined;

    // Stored before the customer can pay, so every payment has a row to match.
    const txRef = `fayaa_${randomUUID()}`;
    await prisma.flutterwaveCheckout.create({
      data: {
        userId,
        txRef,
        planId: paymentPlan.id,
        amount: offer.amount,
        currency: pricing.currency,
        customerEmail: email,
        flutterwavePlanId,
      },
    });

    const url = await flutterwaveApi.createPaymentLink({
      txRef,
      amount: offer.amount,
      currency: pricing.currency,
      redirectUrl: `${config.frontendUrl}${routes.FlutterwaveReturnRoute.to}`,
      email,
      description: name,
      flutterwavePlanId,
    });
    return { session: { kind: "redirect", id: txRef, url } };
  },
  // Flutterwave has no billing portal (the account page has a cancel button
  // instead). Customers who subscribed through Stripe still get Stripe's.
  fetchCustomerPortalUrl: stripePaymentProcessor.fetchCustomerPortalUrl,
  webhook: flutterwaveWebhook,
  webhookMiddlewareConfigFn: flutterwaveMiddlewareConfigFn,
  /** Dollars, like the other processors: naira is converted at the current rate. */
  fetchTotalRevenue: async () => {
    const [stripeRevenue, payments] = await Promise.all([
      stripePaymentProcessor.fetchTotalRevenue(),
      prisma.payment.groupBy({
        by: ["currency"],
        where: { provider: "flutterwave" },
        _sum: { amountCents: true },
      }),
    ]);
    return payments.reduce((total, { currency, _sum }) => {
      const amount = (_sum.amountCents ?? 0) / 100;
      if (currency === "usd") return total + amount;
      const rate = env.FLUTTERWAVE_NGN_PER_USD;
      return rate ? total + amount / rate : total;
    }, stripeRevenue);
  },
};
