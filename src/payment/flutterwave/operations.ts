import type { FlutterwaveCheckout } from "wasp/entities";
import { HttpError } from "wasp/server";
import type {
  CancelFlutterwaveSubscription,
  ConfirmFlutterwavePayment,
  GetCheckoutPricing,
  GetFlutterwaveSubscription,
} from "wasp/server/operations";
import * as z from "zod";
import { ensureArgsSchemaOrThrowHttpError } from "../../server/validation";
import { paymentProcessor } from "../paymentProcessor";
import { SubscriptionStatus } from "../plans";
import { type CheckoutPricing, USD_PRICING } from "../prices";
import { flutterwaveApi } from "./flutterwaveApi";
import {
  endSubscription,
  fulfillTransaction,
  type FulfillmentEntities,
} from "./fulfillment";
import { getFlutterwavePricing } from "./pricing";

/** The currency the pricing page should show. Public. */
export const getCheckoutPricing: GetCheckoutPricing<
  void,
  CheckoutPricing
> = async () =>
  paymentProcessor.id === "flutterwave" ? getFlutterwavePricing() : USD_PRICING;

const confirmSchema = z.object({
  transactionId: z.number().int().positive(),
  txRef: z.string().startsWith("fayaa_").max(100),
});

export type ConfirmFlutterwavePaymentResult =
  | { status: "fulfilled"; credits: number }
  | { status: "pending" | "failed" };

/** Called when the buyer returns from Flutterwave, so access never waits on the webhook. */
export const confirmFlutterwavePayment: ConfirmFlutterwavePayment<
  z.infer<typeof confirmSchema>,
  ConfirmFlutterwavePaymentResult
> = async (rawArgs, context) => {
  if (!context.user) throw new HttpError(401, "Sign in to finish checkout.");
  const { transactionId, txRef } = ensureArgsSchemaOrThrowHttpError(
    confirmSchema,
    rawArgs,
  );
  // Checked before calling Flutterwave, so strangers can't probe transaction ids.
  const checkout = await context.entities.FlutterwaveCheckout.findUnique({
    where: { txRef },
  });
  if (!checkout || checkout.userId !== context.user.id) {
    throw new HttpError(404, "Checkout not found.");
  }

  const result = await fulfillTransaction(
    transactionId,
    context.entities,
    flutterwaveApi,
    { userId: context.user.id, txRef },
  );
  if (result.status === "rejected") {
    console.error(
      `[flutterwave] Transaction ${transactionId} not granted: ${result.reason}`,
    );
    throw new HttpError(400, "This payment doesn't match your order.");
  }
  if (result.status !== "fulfilled") return { status: result.status };
  const user = await context.entities.User.findUniqueOrThrow({
    where: { id: context.user.id },
    select: { credits: true },
  });
  return { status: "fulfilled", credits: user.credits };
};

/** The user's paid checkout for the plan they are on now, if Flutterwave bills it. */
async function findCurrentSubscription(
  userId: string,
  entities: FulfillmentEntities,
): Promise<FlutterwaveCheckout | null> {
  const user = await entities.User.findUniqueOrThrow({
    where: { id: userId },
    select: { subscriptionPlan: true, subscriptionStatus: true },
  });
  if (
    user.subscriptionStatus !== SubscriptionStatus.Active ||
    !user.subscriptionPlan
  ) {
    return null;
  }
  return entities.FlutterwaveCheckout.findFirst({
    where: {
      userId,
      planId: user.subscriptionPlan,
      flutterwavePlanId: { not: null },
      paidAt: { not: null },
    },
    orderBy: { createdAt: "desc" },
  });
}

export const getFlutterwaveSubscription: GetFlutterwaveSubscription<
  void,
  { canCancel: boolean }
> = async (_args, context) => {
  if (!context.user) throw new HttpError(401, "Please sign in.");
  const checkout = await findCurrentSubscription(
    context.user.id,
    context.entities,
  );
  return { canCancel: checkout !== null };
};

export const cancelFlutterwaveSubscription: CancelFlutterwaveSubscription<
  void,
  void
> = async (_args, context) => {
  if (!context.user) throw new HttpError(401, "Please sign in.");
  const checkout = await findCurrentSubscription(
    context.user.id,
    context.entities,
  );
  if (!checkout) throw new HttpError(404, "No active subscription to cancel.");

  try {
    const active = await flutterwaveApi.listActiveSubscriptions(
      checkout.customerEmail,
    );
    for (const subscription of active) {
      if (Number(subscription.plan) === checkout.flutterwavePlanId) {
        await flutterwaveApi.cancelSubscription(subscription.id);
      }
    }
  } catch (error) {
    // Leave the plan active here: the customer must not believe billing stopped.
    console.error("[flutterwave] Could not cancel a subscription:", error);
    throw new HttpError(
      502,
      "We couldn't reach the payment provider, so your plan is not cancelled yet. Please try again.",
    );
  }
  await endSubscription(checkout, context.entities.User);
};
