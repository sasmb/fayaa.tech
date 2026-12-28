import { type PrismaClient } from "@prisma/client";

/**
 * Provider-agnostic record of one successful charge, stored in `Payment`.
 * Every payment provider's webhook (Stripe, Flutterwave, ...) should call
 * `recordPayment` once a charge is confirmed, before granting credits or
 * activating a plan, so the founder's console sees all revenue in one place.
 */
export type LedgerPayment = {
  /** Lower-case provider name, e.g. "stripe" or "flutterwave". */
  provider: string;
  /** The provider's id for the charge (Stripe invoice id, Flutterwave tx id). Unique. */
  externalId: string;
  /** Our user id, when the caller already knows it. */
  userId?: string | null;
  /** The provider's customer id, used to find the user when userId is not given. */
  paymentProcessorUserId?: string | null;
  planId: string | null;
  kind: "subscription" | "credits" | "unknown";
  /** Amount actually paid, in the currency's minor unit (cents, kobo). */
  amountCents: number;
  /** ISO currency code; stored lower-case. */
  currency: string;
  creditsGranted?: number | null;
  paidAt: Date;
};

/** Idempotent on `externalId`, so webhook retries and backfills are safe. */
export async function recordPayment(
  payment: LedgerPayment,
  paymentDelegate: PrismaClient["payment"],
  userDelegate: PrismaClient["user"],
): Promise<void> {
  let userId = payment.userId ?? null;
  if (!userId && payment.paymentProcessorUserId) {
    const user = await userDelegate.findUnique({
      where: { paymentProcessorUserId: payment.paymentProcessorUserId },
      select: { id: true },
    });
    userId = user?.id ?? null;
  }

  const data = {
    provider: payment.provider.toLowerCase(),
    paymentProcessorUserId: payment.paymentProcessorUserId ?? null,
    planId: payment.planId,
    kind: payment.kind,
    amountCents: payment.amountCents,
    currency: payment.currency.toLowerCase(),
    creditsGranted: payment.creditsGranted ?? null,
    paidAt: payment.paidAt,
    userId,
  };

  await paymentDelegate.upsert({
    where: { externalId: payment.externalId },
    create: { externalId: payment.externalId, ...data },
    update: data,
  });
}
