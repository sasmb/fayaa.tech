import { type PrismaClient } from "@prisma/client";
import express from "express";
import type { Stripe } from "stripe";
import { env, type MiddlewareConfigFn } from "wasp/server";
import { type PaymentsWebhook } from "wasp/server/api";
import { emailSender } from "wasp/server/email";
import { assertUnreachable } from "../../shared/utils";
import { seedanceLaunchBonusCredits } from "../../marketing/seedanceLaunch";
import { UnhandledWebhookEventError } from "../errors";
import { getPaymentPlanIdByPaymentProcessorPlanId } from "../paymentProcessorPlans";
import { PaymentPlanId, paymentPlans, SubscriptionStatus } from "../plans";
import { processWebhookEventOnce } from "../processedWebhookEvent";
import { grantData } from "../../credits/ledger";
import { updateUserCredits, updateUserSubscription } from "../user";
import {
  stripeInvoiceToPaymentRecord,
  upsertStripePayment,
} from "./paymentRecord";
import { stripeApi } from "./stripeApi";

/**
 * Stripe requires a raw request to construct events successfully.
 */
export const stripeMiddlewareConfigFn: MiddlewareConfigFn = (
  middlewareConfig,
) => {
  middlewareConfig.delete("express.json");
  middlewareConfig.set(
    "express.raw",
    express.raw({ type: "application/json" }),
  );
  return middlewareConfig;
};

export const stripeWebhook: PaymentsWebhook = async (
  request,
  response,
  context,
) => {
  const prismaUserDelegate = context.entities.User;
  try {
    const event = constructStripeEvent(request);

    await processWebhookEventOnce(
      { paymentProcessorEventId: event.id, eventType: event.type },
      context.entities.ProcessedWebhookEvent,
      () =>
        handleStripeEvent(
          event,
          prismaUserDelegate,
          context.entities.Payment,
          context.entities.ProcessedWebhookEvent,
        ),
    );
    return response.status(204).send();
  } catch (error) {
    if (error instanceof UnhandledWebhookEventError) {
      // In development, it is likely that we will receive events that we are not handling.
      // E.g. via the `stripe trigger` command.
      if (process.env.NODE_ENV === "development") {
        console.info("Unhandled Stripe webhook event in development: ", error);
      } else if (process.env.NODE_ENV === "production") {
        console.error("Unhandled Stripe webhook event in production: ", error);
      }

      // We must return a 2XX status code, otherwise Stripe will keep retrying the event.
      return response.status(204).send();
    }

    console.error("Stripe webhook error:", error);
    if (error instanceof Error) {
      return response.status(400).json({ error: error.message });
    } else {
      return response
        .status(500)
        .json({ error: "Error processing Stripe webhook event" });
    }
  }
};

function constructStripeEvent(request: express.Request): Stripe.Event {
  const stripeWebhookSecret = env.STRIPE_WEBHOOK_SECRET;
  const stripeSignature = request.headers["stripe-signature"];
  if (!stripeSignature) {
    throw new Error("Stripe webhook signature not provided");
  }

  return stripeApi.webhooks.constructEvent(
    request.body,
    stripeSignature,
    stripeWebhookSecret || "",
  );
}

async function handleStripeEvent(
  event: Stripe.Event,
  prismaUserDelegate: PrismaClient["user"],
  paymentDelegate: PrismaClient["payment"],
  processedDelegate: PrismaClient["processedWebhookEvent"],
): Promise<void> {
  // If you'd like to handle more events, you can add more cases below.
  // When deploying your app, you configure your webhook in the Stripe dashboard
  // to only send the events that you're handling above.
  // See: https://docs.opensaas.sh/guides/deploying/#setting-up-your-stripe-webhook
  switch (event.type) {
    case "invoice.paid":
      await fulfillPaidInvoice(
        event.data.object,
        prismaUserDelegate,
        paymentDelegate,
        processedDelegate,
      );
      break;
    case "customer.subscription.updated":
      await handleCustomerSubscriptionUpdated(event, prismaUserDelegate);
      break;
    case "customer.subscription.deleted":
      await handleCustomerSubscriptionDeleted(event, prismaUserDelegate);
      break;
    default:
      throw new UnhandledWebhookEventError(event.type);
  }
}

/**
 * Grants what a paid invoice bought (credits or a plan), exactly once per
 * invoice. Called by the `invoice.paid` webhook AND by `confirmCheckoutSession`
 * when the buyer lands back on /checkout, so access never waits on the webhook.
 * Both paths share the `invoice-fulfilled:<id>` key, so whichever runs first
 * grants and the other is a no-op.
 */
export async function fulfillPaidInvoice(
  invoice: Stripe.Invoice,
  prismaUserDelegate: PrismaClient["user"],
  paymentDelegate: PrismaClient["payment"],
  processedDelegate: PrismaClient["processedWebhookEvent"],
): Promise<void> {
  if (!invoice.id) throw new Error("Invoice id is missing");
  await processWebhookEventOnce(
    { paymentProcessorEventId: `invoice-fulfilled:${invoice.id}`, eventType: "invoice.fulfilled" },
    processedDelegate,
    () => grantInvoice(invoice, prismaUserDelegate, paymentDelegate),
  );
}

async function grantInvoice(
  invoice: Stripe.Invoice,
  prismaUserDelegate: PrismaClient["user"],
  paymentDelegate: PrismaClient["payment"],
): Promise<void> {
  // Record the revenue first. The upsert is idempotent, so if granting credits
  // below fails and Stripe retries, we don't double count the payment.
  const paymentRecord = stripeInvoiceToPaymentRecord(invoice);
  if (paymentRecord) {
    await upsertStripePayment(
      paymentRecord,
      paymentDelegate,
      prismaUserDelegate,
    );
  }

  const customerId = getCustomerId(invoice.customer);
  const invoicePaidAtDate = getInvoicePaidAtDate(invoice);
  const paymentPlanId = getPaymentPlanIdByPaymentProcessorPlanId(
    getInvoicePriceId(invoice),
  );

  switch (paymentPlanId) {
    case PaymentPlanId.Credits10:
    case PaymentPlanId.CreditsStarter:
    case PaymentPlanId.CreditsCreator:
    case PaymentPlanId.CreditsStudio:
      await updateUserCredits(
        {
          paymentProcessorUserId: customerId,
          datePaid: invoicePaidAtDate,
          numOfCreditsPurchased: withLaunchBonus(
            paymentPlans[paymentPlanId].effect.amount,
            invoicePaidAtDate,
          ),
          invoiceId: invoice.id,
        },
        prismaUserDelegate,
      );
      break;
    case PaymentPlanId.Pro:
    case PaymentPlanId.Hobby:
    case PaymentPlanId.PlusMonthly:
    case PaymentPlanId.PlusAnnual:
    case PaymentPlanId.UltraMonthly:
    case PaymentPlanId.UltraAnnual:
      await updateUserSubscription(
        {
          paymentProcessorUserId: customerId,
          datePaid: invoicePaidAtDate,
          paymentPlanId,
          subscriptionStatus: SubscriptionStatus.Active,
          invoiceId: invoice.id,
        },
        prismaUserDelegate,
      );
      // Seedance Week: a new subscription's first payment gets bonus credits.
      if (invoice.billing_reason === "subscription_create") {
        const plan = paymentPlans[paymentPlanId];
        const bonus = seedanceLaunchBonusCredits(
          "monthlyCredits" in plan ? plan.monthlyCredits : 0,
          invoicePaidAtDate,
        );
        if (bonus > 0) {
          await prismaUserDelegate.update({
            where: { paymentProcessorUserId: customerId },
            data: grantData(bonus, "bonus", {
              refType: "invoice",
              refId: invoice.id,
              note: "Seedance Week launch bonus",
            }),
          });
        }
      }
      break;
    default:
      assertUnreachable(paymentPlanId);
  }
}

/** Credit pack amount plus the Seedance Week bonus when paid during the launch. */
function withLaunchBonus(baseCredits: number, paidAt: Date): number {
  return baseCredits + seedanceLaunchBonusCredits(baseCredits, paidAt);
}

function getInvoicePriceId(invoice: Stripe.Invoice): Stripe.Price["id"] {
  const invoiceLineItems = invoice.lines.data;
  // We only expect one line item.
  // If your workflow expects more, you should change this function to handle them.
  if (invoiceLineItems.length !== 1) {
    throw new Error("There should be exactly one line item in Stripe invoice");
  }

  const lineItem = invoiceLineItems[0] as Stripe.InvoiceLineItem & {
    price?: { id?: string } | string;
  };
  const priceId =
    lineItem.pricing?.price_details?.price ??
    (typeof lineItem.price === "string"
      ? lineItem.price
      : lineItem.price?.id);
  if (!priceId) {
    throw new Error("Unable to extract price id from items");
  }

  return priceId;
}

async function handleCustomerSubscriptionUpdated(
  event: Stripe.CustomerSubscriptionUpdatedEvent,
  prismaUserDelegate: PrismaClient["user"],
): Promise<void> {
  const subscription = event.data.object;

  // There are other subscription statuses, such as `trialing` that we are not handling.
  const subscriptionStatus = getOpenSaasSubscriptionStatus(subscription);
  if (!subscriptionStatus) {
    return;
  }

  const customerId = getCustomerId(subscription.customer);
  const paymentPlanId = getPaymentPlanIdByPaymentProcessorPlanId(
    getSubscriptionPriceId(subscription),
  );

  const user = await updateUserSubscription(
    { paymentProcessorUserId: customerId, paymentPlanId, subscriptionStatus },
    prismaUserDelegate,
  );

  if (subscription.cancel_at_period_end && user.email) {
    await emailSender.send({
      to: user.email,
      subject: "We hate to see you go :(",
      text: "We hate to see you go. Here is a sweet offer...",
      html: "We hate to see you go. Here is a sweet offer...",
    });
  }
}

function getOpenSaasSubscriptionStatus(
  subscription: Stripe.Subscription,
): SubscriptionStatus | undefined {
  const stripeToOpenSaasSubscriptionStatus: Record<
    Stripe.Subscription.Status,
    SubscriptionStatus | undefined
  > = {
    trialing: SubscriptionStatus.Active,
    active: SubscriptionStatus.Active,
    past_due: SubscriptionStatus.PastDue,
    canceled: SubscriptionStatus.Deleted,
    unpaid: SubscriptionStatus.Deleted,
    incomplete_expired: SubscriptionStatus.Deleted,
    paused: undefined,
    incomplete: undefined,
  };

  const subscriptionStatus =
    stripeToOpenSaasSubscriptionStatus[subscription.status];

  if (
    subscriptionStatus === SubscriptionStatus.Active &&
    subscription.cancel_at_period_end
  ) {
    return SubscriptionStatus.CancelAtPeriodEnd;
  }

  return subscriptionStatus;
}

function getSubscriptionPriceId(
  subscription: Stripe.Subscription,
): Stripe.Price["id"] {
  const subscriptionItems = subscription.items.data;
  // We only expect one subscription item.
  // If your workflow expects more, you should change this function to handle them.
  if (subscriptionItems.length !== 1) {
    throw new Error(
      "There should be exactly one subscription item in Stripe subscription",
    );
  }

  return subscriptionItems[0].price.id;
}

async function handleCustomerSubscriptionDeleted(
  event: Stripe.CustomerSubscriptionDeletedEvent,
  prismaUserDelegate: PrismaClient["user"],
): Promise<void> {
  const subscription = event.data.object;
  const customerId = getCustomerId(subscription.customer);

  await updateUserSubscription(
    {
      paymentProcessorUserId: customerId,
      subscriptionStatus: SubscriptionStatus.Deleted,
    },
    prismaUserDelegate,
  );
}

function getCustomerId(
  customer: string | Stripe.Customer | Stripe.DeletedCustomer | null,
): Stripe.Customer["id"] {
  if (!customer) {
    throw new Error("Customer is missing");
  } else if (typeof customer === "string") {
    return customer;
  } else {
    return customer.id;
  }
}

function getInvoicePaidAtDate(invoice: Stripe.Invoice): Date {
  if (!invoice.status_transitions.paid_at) {
    throw new Error("Invoice has not been paid yet");
  }

  // Stripe returns timestamps in seconds (Unix time),
  // so we multiply by 1000 to convert to milliseconds.
  return new Date(invoice.status_transitions.paid_at * 1000);
}
