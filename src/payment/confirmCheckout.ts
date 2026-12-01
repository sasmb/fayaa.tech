import { HttpError } from "wasp/server";
import type { Stripe } from "stripe";
import { paymentProcessor } from "./paymentProcessor";
import { fulfillPaidInvoice } from "./stripe/webhook";
import { stripeApi } from "./stripe/stripeApi";

export type ConfirmCheckoutResult =
  | { status: "fulfilled"; credits: number; subscriptionPlan: string | null; subscriptionStatus: string | null }
  | { status: "pending" }
  | { status: "unpaid" };

/**
 * Called by /checkout when the buyer returns from Stripe. Looks the session up
 * with Stripe, checks it belongs to this user and is paid, and grants the
 * purchase right away through the same idempotent path the webhook uses. The
 * webhook stays as the backup for buyers who close the tab.
 */
export const confirmCheckoutSession = async (
  args: { sessionId?: unknown },
  context: any,
): Promise<ConfirmCheckoutResult> => {
  if (!context.user?.id) throw new HttpError(401, "Sign in to finish checkout.");
  const sessionId = typeof args?.sessionId === "string" ? args.sessionId : "";
  if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) {
    throw new HttpError(400, "Invalid checkout session.");
  }
  if (paymentProcessor.id !== "stripe") return { status: "pending" };

  const user = await context.entities.User.findUnique({
    where: { id: context.user.id },
    select: { paymentProcessorUserId: true },
  });

  let session: Stripe.Checkout.Session;
  try {
    session = await stripeApi.checkout.sessions.retrieve(sessionId);
  } catch {
    throw new HttpError(404, "Checkout session not found.");
  }
  const customerId =
    typeof session.customer === "string" ? session.customer : session.customer?.id;
  if (!customerId || customerId !== user?.paymentProcessorUserId) {
    throw new HttpError(403, "This checkout belongs to another account.");
  }
  if (session.payment_status === "unpaid") return { status: "unpaid" };

  const invoiceId =
    typeof session.invoice === "string" ? session.invoice : session.invoice?.id;
  // Stripe attaches the invoice a moment after payment; the page asks again.
  if (!invoiceId) return { status: "pending" };
  const invoice = await stripeApi.invoices.retrieve(invoiceId);
  if (invoice.status !== "paid" || !invoice.status_transitions?.paid_at) {
    return { status: "pending" };
  }

  await fulfillPaidInvoice(
    invoice,
    context.entities.User,
    context.entities.Payment,
    context.entities.ProcessedWebhookEvent,
  );

  const fresh = await context.entities.User.findUnique({
    where: { id: context.user.id },
    select: { credits: true, subscriptionPlan: true, subscriptionStatus: true },
  });
  return {
    status: "fulfilled",
    credits: fresh?.credits ?? 0,
    subscriptionPlan: fresh?.subscriptionPlan ?? null,
    subscriptionStatus: fresh?.subscriptionStatus ?? null,
  };
};
