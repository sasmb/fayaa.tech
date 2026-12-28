import type { FlutterwaveCheckout } from "wasp/entities";
import type { PrismaClient } from "wasp/server";
import { seedanceLaunchBonusCredits } from "../../marketing/seedanceLaunch";
import { parsePaymentPlanId, paymentPlans, SubscriptionStatus } from "../plans";
import { creditsPerPayment } from "../prices";
import { normalizeEmail } from "./email";
import type { flutterwaveApi, FlutterwaveTransaction } from "./flutterwaveApi";

/** Passed in, so this module has no server-only imports and can be unit tested. */
type FlutterwaveApi = Pick<
  typeof flutterwaveApi,
  "verifyTransaction" | "listActiveSubscriptions"
>;

export interface FulfillmentEntities {
  User: PrismaClient["user"];
  FlutterwaveCheckout: PrismaClient["flutterwaveCheckout"];
}

export type FulfillmentResult =
  | { status: "fulfilled"; checkout: FlutterwaveCheckout }
  | { status: "pending" }
  | { status: "failed" }
  /** Not one of our checkouts, or the amount or currency is wrong. */
  | { status: "rejected"; reason: string };

/**
 * Grants what a Flutterwave transaction paid for, exactly once.
 *
 * Both the webhook and the return page call this. Neither is trusted: the
 * transaction is always looked up at Flutterwave and compared with the checkout
 * we stored. The Payment row (unique on the transaction id) and the credits are
 * written in one statement, so a repeat delivery cannot grant twice and a crash
 * cannot record a payment without its credits.
 */
export async function fulfillTransaction(
  transactionId: number,
  entities: FulfillmentEntities,
  api: FlutterwaveApi,
  /** Set by the return page: only this user's own checkout may be confirmed. */
  owner?: { userId: string; txRef: string },
): Promise<FulfillmentResult> {
  const transaction = await api.verifyTransaction(transactionId);

  if (owner && transaction.tx_ref !== owner.txRef) {
    return { status: "rejected", reason: "Transaction reference mismatch" };
  }
  if (transaction.status === "failed") return { status: "failed" };
  if (transaction.status !== "successful") return { status: "pending" };

  const checkout = await findCheckout(transaction, entities);
  if (!checkout || (owner && checkout.userId !== owner.userId)) {
    return { status: "rejected", reason: "No matching checkout" };
  }
  if (
    transaction.currency !== checkout.currency ||
    Number(transaction.amount) < checkout.amount
  ) {
    return {
      status: "rejected",
      reason: `Paid ${transaction.currency} ${transaction.amount}, expected ${checkout.currency} ${checkout.amount}`,
    };
  }

  await grantPayment(transaction, checkout, entities.User);
  return { status: "fulfilled", checkout };
}

async function findCheckout(
  transaction: FlutterwaveTransaction,
  entities: FulfillmentEntities,
): Promise<FlutterwaveCheckout | null> {
  const byReference = await entities.FlutterwaveCheckout.findUnique({
    where: { txRef: transaction.tx_ref },
  });
  if (byReference) return byReference;

  // Automatic renewals may carry a reference we never created. Match them to the
  // subscription they renew: same customer, same Flutterwave plan or exact price.
  const email = normalizeEmail(transaction.customer?.email);
  if (!email || !transaction.payment_type?.startsWith("card")) return null;
  const planId = Number(transaction.plan) || null;
  return entities.FlutterwaveCheckout.findFirst({
    where: {
      customerEmail: email,
      paidAt: { not: null },
      currency: transaction.currency,
      flutterwavePlanId: planId ?? { not: null },
      ...(planId ? {} : { amount: Number(transaction.amount) }),
    },
    orderBy: { createdAt: "desc" },
  });
}

async function grantPayment(
  transaction: FlutterwaveTransaction,
  checkout: FlutterwaveCheckout,
  userDelegate: PrismaClient["user"],
): Promise<void> {
  const planId = parsePaymentPlanId(checkout.planId);
  const kind = paymentPlans[planId].effect.kind;
  const paidAt = parsePaidAt(transaction.created_at);
  const baseCredits = creditsPerPayment(planId);
  // Launch bonus: every pack, but only the first payment of a subscription.
  const bonus =
    kind === "credits" || !checkout.paidAt
      ? seedanceLaunchBonusCredits(baseCredits, paidAt)
      : 0;
  const credits = baseCredits + bonus;

  try {
    await userDelegate.update({
      where: { id: checkout.userId },
      data: {
        credits: { increment: credits },
        datePaid: paidAt,
        ...(kind === "subscription"
          ? {
              subscriptionPlan: planId,
              subscriptionStatus: SubscriptionStatus.Active,
            }
          : {}),
        payments: {
          create: {
            provider: "flutterwave",
            externalId: `flw_${transaction.id}`,
            planId,
            kind,
            amountCents: Math.round(Number(transaction.amount) * 100),
            currency: transaction.currency.toLowerCase(),
            creditsGranted: credits,
            paidAt,
          },
        },
        flutterwaveCheckouts: {
          update: {
            where: { id: checkout.id },
            data: { paidAt: checkout.paidAt ?? paidAt },
          },
        },
      },
    });
  } catch (error) {
    // The payment already exists, so its credits were already granted.
    if ((error as { code?: unknown }).code === "P2002") return;
    throw error;
  }
}

function parsePaidAt(createdAt: string | undefined): Date {
  const date = createdAt ? new Date(createdAt) : new Date();
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

/**
 * Marks the user unsubscribed after Flutterwave ends a subscription (cancelled
 * from an email, or three failed charges). Credits already bought stay.
 */
export async function handleSubscriptionCancelled(
  customerEmail: string,
  flutterwavePlanId: number,
  entities: FulfillmentEntities,
  api: FlutterwaveApi,
): Promise<void> {
  const email = normalizeEmail(customerEmail);
  const checkout = await entities.FlutterwaveCheckout.findFirst({
    where: { customerEmail: email, flutterwavePlanId, paidAt: { not: null } },
    orderBy: { createdAt: "desc" },
  });
  if (!checkout) return;
  // The event can be late: ignore it if the customer has since resubscribed.
  const active = await api.listActiveSubscriptions(email);
  if (active.some((s) => Number(s.plan) === flutterwavePlanId)) return;
  await endSubscription(checkout, entities.User);
}

/** Only touches users still on the plan that ended. */
export async function endSubscription(
  checkout: FlutterwaveCheckout,
  userDelegate: PrismaClient["user"],
): Promise<void> {
  await userDelegate.updateMany({
    where: { id: checkout.userId, subscriptionPlan: checkout.planId },
    data: { subscriptionStatus: SubscriptionStatus.Deleted },
  });
}
