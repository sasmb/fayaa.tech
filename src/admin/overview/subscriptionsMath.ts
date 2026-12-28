/**
 * Subscription and revenue-by-provider figures for the founder's console.
 *
 * Provider-agnostic on purpose: everything here comes from `User`
 * (subscriptionStatus / subscriptionPlan, which every payment provider's
 * webhook keeps up to date) and from `Payment` rows, which carry a
 * `provider` column ("stripe", "flutterwave", ...).
 */

const DAY_MS = 24 * 60 * 60 * 1000;

export type SubUserInput = {
  id: string;
  email: string | null;
  username: string | null;
  createdAt: Date;
  subscriptionPlan: string | null;
  subscriptionStatus: string | null;
};

export type SubPaymentInput = {
  id: string;
  userId: string | null;
  provider: string;
  amountCents: number;
  currency: string;
  paidAt: Date;
  kind: string;
  planId: string | null;
};

/** Statuses that still have a paid-up plan. */
const LIVE_STATUSES = new Set(["active", "cancel_at_period_end", "past_due"]);

export type SubscriptionStatusKey =
  | "active"
  | "cancel_at_period_end"
  | "past_due"
  | "deleted";

export type SubscriptionRow = {
  userId: string;
  userLabel: string;
  plan: string | null;
  status: string;
  provider: string | null;
  lastPaidAt: Date | null;
  lastAmountCents: number | null;
  currency: string | null;
  /** Normalised to one month (annual payments divided by 12). */
  monthlyCents: number | null;
  nextRenewalAt: Date | null;
  lifetimeCents: number;
  subscribedSince: Date | null;
};

export type PlanSummary = {
  plan: string;
  subscribers: number;
  mrrCents: number;
};

export type SubscriptionSummary = {
  counts: Record<SubscriptionStatusKey, number>;
  /** Paying now: active + cancelling at period end. */
  live: number;
  mrrCents: number;
  arrCents: number;
  currency: string;
  /** MRR in other currencies, when there is more than one. */
  otherMrr: { currency: string; mrrCents: number }[];
  new30d: number;
  renewalsNext7d: number;
  renewalsNext7dCents: number;
  /** Live subscribers with no recorded payment (MRR can't include them). */
  withoutPayment: number;
  byPlan: PlanSummary[];
  rows: SubscriptionRow[];
};

export type ProviderRevenue = {
  provider: string;
  currency: string;
  payments: number;
  subscriptionCents: number;
  creditsCents: number;
  totalCents: number;
  last30dCents: number;
};

function isAnnual(planId: string | null | undefined): boolean {
  return !!planId && /annual|year/i.test(planId);
}

export function buildSubscriptionSummary(
  users: SubUserInput[],
  payments: SubPaymentInput[],
  now: Date,
  currency: string,
): SubscriptionSummary {
  const nowMs = now.getTime();
  const subPaymentsByUser = new Map<string, SubPaymentInput[]>();
  for (const p of payments) {
    if (p.kind !== "subscription" || !p.userId) continue;
    const list = subPaymentsByUser.get(p.userId) ?? [];
    list.push(p);
    subPaymentsByUser.set(p.userId, list);
  }
  for (const list of subPaymentsByUser.values()) {
    list.sort((a, b) => a.paidAt.getTime() - b.paidAt.getTime());
  }

  const counts: Record<SubscriptionStatusKey, number> = {
    active: 0,
    cancel_at_period_end: 0,
    past_due: 0,
    deleted: 0,
  };
  const mrrByCurrency = new Map<string, number>();
  const planMap = new Map<string, PlanSummary>();
  const rows: SubscriptionRow[] = [];
  let new30d = 0;
  let renewalsNext7d = 0;
  let renewalsNext7dCents = 0;
  let withoutPayment = 0;

  for (const u of users) {
    const status = u.subscriptionStatus;
    const list = subPaymentsByUser.get(u.id) ?? [];
    if (!status && list.length === 0) continue;

    if (status && status in counts) {
      counts[status as SubscriptionStatusKey]++;
    }

    const first = list[0];
    const last = list[list.length - 1];
    if (first && nowMs - first.paidAt.getTime() <= 30 * DAY_MS) new30d++;

    const plan = u.subscriptionPlan ?? last?.planId ?? null;
    const annual = isAnnual(last?.planId ?? plan);
    const monthlyCents = last
      ? Math.round(annual ? last.amountCents / 12 : last.amountCents)
      : null;
    const nextRenewalAt =
      last && status === "active"
        ? new Date(last.paidAt.getTime() + (annual ? 365 : 30) * DAY_MS)
        : null;

    const live = !!status && LIVE_STATUSES.has(status);
    const paying = status === "active" || status === "cancel_at_period_end";
    if (paying) {
      if (last && monthlyCents !== null) {
        mrrByCurrency.set(
          last.currency,
          (mrrByCurrency.get(last.currency) ?? 0) + monthlyCents,
        );
      } else {
        withoutPayment++;
      }
    }
    if (live) {
      const key = plan ?? "unknown";
      const entry = planMap.get(key) ?? { plan: key, subscribers: 0, mrrCents: 0 };
      entry.subscribers++;
      if (paying && last?.currency === currency && monthlyCents !== null) {
        entry.mrrCents += monthlyCents;
      }
      planMap.set(key, entry);
    }
    if (nextRenewalAt) {
      const delta = nextRenewalAt.getTime() - nowMs;
      if (delta >= 0 && delta <= 7 * DAY_MS) {
        renewalsNext7d++;
        if (last?.currency === currency) renewalsNext7dCents += last.amountCents;
      }
    }

    rows.push({
      userId: u.id,
      userLabel: u.email ?? u.username ?? u.id,
      plan,
      status: status ?? "unknown",
      provider: last?.provider ?? null,
      lastPaidAt: last?.paidAt ?? null,
      lastAmountCents: last?.amountCents ?? null,
      currency: last?.currency ?? null,
      monthlyCents,
      nextRenewalAt,
      lifetimeCents: list.reduce((s, p) => s + p.amountCents, 0),
      subscribedSince: first?.paidAt ?? null,
    });
  }

  const statusOrder: Record<string, number> = {
    past_due: 0,
    active: 1,
    cancel_at_period_end: 2,
    deleted: 3,
  };
  rows.sort(
    (a, b) =>
      (statusOrder[a.status] ?? 4) - (statusOrder[b.status] ?? 4) ||
      (a.nextRenewalAt?.getTime() ?? Infinity) -
        (b.nextRenewalAt?.getTime() ?? Infinity) ||
      (b.lastPaidAt?.getTime() ?? 0) - (a.lastPaidAt?.getTime() ?? 0),
  );

  const mrrCents = mrrByCurrency.get(currency) ?? 0;
  return {
    counts,
    live: counts.active + counts.cancel_at_period_end,
    mrrCents,
    arrCents: mrrCents * 12,
    currency,
    otherMrr: [...mrrByCurrency.entries()]
      .filter(([c]) => c !== currency)
      .map(([c, mrr]) => ({ currency: c, mrrCents: mrr })),
    new30d,
    renewalsNext7d,
    renewalsNext7dCents,
    withoutPayment,
    byPlan: [...planMap.values()].sort((a, b) => b.subscribers - a.subscribers),
    rows,
  };
}

export function buildProviderRevenue(
  payments: SubPaymentInput[],
  now: Date,
): ProviderRevenue[] {
  const since30 = now.getTime() - 30 * DAY_MS;
  const map = new Map<string, ProviderRevenue>();
  for (const p of payments) {
    const key = `${p.provider}:${p.currency}`;
    const entry =
      map.get(key) ??
      {
        provider: p.provider,
        currency: p.currency,
        payments: 0,
        subscriptionCents: 0,
        creditsCents: 0,
        totalCents: 0,
        last30dCents: 0,
      };
    entry.payments++;
    entry.totalCents += p.amountCents;
    if (p.kind === "subscription") entry.subscriptionCents += p.amountCents;
    else entry.creditsCents += p.amountCents;
    if (p.paidAt.getTime() >= since30) entry.last30dCents += p.amountCents;
    map.set(key, entry);
  }
  return [...map.values()].sort((a, b) => b.totalCents - a.totalCents);
}
