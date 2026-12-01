/**
 * Every change to a user's credit balance goes through here.
 *
 * Each balance change and its CreditTransaction row are written by ONE Prisma
 * statement (a nested write), which Prisma runs in a single database
 * transaction. So a charge can never land without its ledger row, a refund can
 * never be applied twice, and a crash between two writes cannot lose credits.
 *
 * Owner/admin accounts are never charged: the platform pays the provider for
 * them at cost, and only the provider cost is recorded.
 */

export type CreditReason =
  | "render_charge"
  | "render_refund"
  | "purchase"
  | "subscription_grant"
  | "bonus"
  | "admin_adjust";

export interface CreditRef {
  refType?: "video_task" | "long_video_job" | "invoice" | string;
  refId?: string;
  /** What the provider bills the platform, in USD cents, before any markup. */
  providerCostCents?: number;
  note?: string;
}

/** Minimal shape of the Prisma `User` delegate this module needs. */
export interface CreditUserDelegate {
  findUnique: (args: any) => Promise<any>;
  update: (args: any) => Promise<any>;
}

/** Prisma raises P2025 when an `update` finds no row matching its `where`. */
export function isRecordNotFound(err: unknown): boolean {
  return (
    !!err &&
    typeof err === "object" &&
    (err as { code?: unknown }).code === "P2025"
  );
}

/**
 * Nested-write fragment for a `User.update` `data` object: records the ledger
 * row in the same statement as the balance change.
 */
export function ledgerRow(delta: number, reason: CreditReason, ref: CreditRef = {}) {
  return {
    creditTransactions: {
      create: {
        delta,
        reason,
        refType: ref.refType ?? null,
        refId: ref.refId ?? null,
        providerCostCents:
          typeof ref.providerCostCents === "number"
            ? Math.max(0, Math.round(ref.providerCostCents))
            : null,
        note: ref.note ? ref.note.slice(0, 500) : null,
      },
    },
  };
}

/**
 * Nested-write fragment that gives credits back to the user who owns a row
 * (VideoTask / LongVideoJob), for use inside that row's own `update`. Using it
 * there makes "mark failed" and "refund" one atomic statement.
 */
export function refundToOwner(amount: number, ref: CreditRef) {
  if (!(amount > 0)) return {};
  return {
    user: {
      update: {
        credits: { increment: amount },
        ...ledgerRow(amount, "render_refund", ref),
      },
    },
  };
}

export type ReserveResult =
  | { ok: true; charged: number; isAdmin: boolean; balanceBefore: number }
  | { ok: false; balance: number };

/**
 * Takes `credits` from the user for a render, atomically and only if the
 * balance covers it. Admin/owner accounts are never charged (charged = 0).
 */
export async function reserveRenderCredits(
  User: CreditUserDelegate,
  userId: string,
  credits: number,
  ref: CreditRef
): Promise<ReserveResult> {
  const user = await User.findUnique({
    where: { id: userId },
    select: { id: true, isAdmin: true, credits: true },
  });
  if (!user) return { ok: false, balance: 0 };
  const balanceBefore = Number(user.credits) || 0;
  if (user.isAdmin) {
    return { ok: true, charged: 0, isAdmin: true, balanceBefore };
  }
  const amount = Math.max(0, Math.ceil(credits));
  if (amount === 0) {
    return { ok: true, charged: 0, isAdmin: false, balanceBefore };
  }
  try {
    await User.update({
      // The balance check and the decrement are one statement: two renders
      // started at once can never both spend the same credits.
      where: { id: userId, credits: { gte: amount } },
      data: {
        credits: { decrement: amount },
        ...ledgerRow(-amount, "render_charge", ref),
      },
    });
    return { ok: true, charged: amount, isAdmin: false, balanceBefore };
  } catch (err) {
    if (isRecordNotFound(err)) return { ok: false, balance: balanceBefore };
    throw err;
  }
}

/**
 * Gives credits back directly (used when a charge must be undone before any
 * job row exists, e.g. the provider rejected the submit).
 */
export async function refundCredits(
  User: CreditUserDelegate,
  userId: string,
  amount: number,
  ref: CreditRef
): Promise<void> {
  if (!(amount > 0)) return;
  await User.update({
    where: { id: userId },
    data: {
      credits: { increment: amount },
      ...ledgerRow(amount, "render_refund", ref),
    },
  });
}

/** Credits granted by a payment, subscription renewal, bonus or admin. */
export function grantData(amount: number, reason: CreditReason, ref: CreditRef = {}) {
  return {
    credits: { increment: amount },
    ...ledgerRow(amount, reason, ref),
  };
}
