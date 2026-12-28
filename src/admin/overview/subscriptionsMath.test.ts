import { describe, expect, it } from "vitest";
import {
  buildProviderRevenue,
  buildSubscriptionSummary,
  type SubPaymentInput,
  type SubUserInput,
} from "./subscriptionsMath";

const now = new Date("2026-12-28T12:00:00Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);

const user = (
  id: string,
  status: string | null,
  plan: string | null,
): SubUserInput => ({
  id,
  email: `${id}@example.com`,
  username: null,
  createdAt: daysAgo(100),
  subscriptionPlan: plan,
  subscriptionStatus: status,
});

const pay = (
  id: string,
  userId: string,
  amountCents: number,
  paidAgo: number,
  planId: string,
  extra: Partial<SubPaymentInput> = {},
): SubPaymentInput => ({
  id,
  userId,
  provider: "stripe",
  amountCents,
  currency: "usd",
  paidAt: daysAgo(paidAgo),
  kind: "subscription",
  planId,
  ...extra,
});

describe("buildSubscriptionSummary", () => {
  const users = [
    user("a", "active", "plus_monthly"),
    user("b", "active", "ultra_annual"),
    user("c", "cancel_at_period_end", "plus_monthly"),
    user("d", "past_due", "plus_monthly"),
    user("e", "deleted", "plus_monthly"),
    user("f", null, null),
    user("g", "active", "plus_monthly"), // no payment recorded yet
  ];
  const payments = [
    pay("p1", "a", 1500, 60, "plus_monthly"),
    pay("p2", "a", 1500, 25, "plus_monthly"),
    pay("p3", "b", 12000, 10, "ultra_annual"),
    pay("p4", "c", 1500, 5, "plus_monthly", {
      provider: "flutterwave",
    }),
    pay("p5", "d", 1500, 40, "plus_monthly"),
    pay("p6", "e", 1500, 90, "plus_monthly"),
    pay("p7", "f", 900, 3, "credits_starter", { kind: "credits" }),
  ];

  it("counts statuses and MRR from the latest payment", () => {
    const s = buildSubscriptionSummary(users, payments, now, "usd");
    expect(s.counts).toEqual({
      active: 3,
      cancel_at_period_end: 1,
      past_due: 1,
      deleted: 1,
    });
    expect(s.live).toBe(4);
    // a 1500 + b 12000/12 + c 1500 ; d past due and g unpaid are left out
    expect(s.mrrCents).toBe(1500 + 1000 + 1500);
    expect(s.arrCents).toBe(4000 * 12);
    expect(s.withoutPayment).toBe(1);
    // b (10d ago) and c (5d ago) started within 30 days; a started 60d ago
    expect(s.new30d).toBe(2);
    // a renews 30d after 25d ago = in 5 days; b is annual; c is cancelling
    expect(s.renewalsNext7d).toBe(1);
    expect(s.renewalsNext7dCents).toBe(1500);
    expect(s.byPlan.find((p) => p.plan === "plus_monthly")?.subscribers).toBe(
      4,
    );
    expect(s.rows[0].status).toBe("past_due");
    expect(s.rows.find((r) => r.userId === "c")?.provider).toBe("flutterwave");
    expect(s.rows.some((r) => r.userId === "f")).toBe(false);
  });

  it("keeps other currencies' MRR apart", () => {
    const s = buildSubscriptionSummary(
      [user("n", "active", "plus_monthly")],
      [pay("n1", "n", 2_000_000, 2, "plus_monthly", { currency: "ngn" })],
      now,
      "usd",
    );
    expect(s.mrrCents).toBe(0);
    expect(s.otherMrr).toEqual([{ currency: "ngn", mrrCents: 2_000_000 }]);
  });
});

describe("buildProviderRevenue", () => {
  it("splits revenue by provider and currency", () => {
    const rows = buildProviderRevenue(
      [
        pay("1", "a", 1500, 40, "plus_monthly"),
        pay("2", "a", 900, 2, "credits_starter", { kind: "credits" }),
        pay("3", "b", 500000, 1, "plus_monthly", {
          provider: "flutterwave",
          currency: "ngn",
        }),
      ],
      now,
    );
    expect(rows).toHaveLength(2);
    const stripe = rows.find((r) => r.provider === "stripe")!;
    expect(stripe.totalCents).toBe(2400);
    expect(stripe.subscriptionCents).toBe(1500);
    expect(stripe.creditsCents).toBe(900);
    expect(stripe.last30dCents).toBe(900);
    expect(rows[0].provider).toBe("flutterwave");
  });
});
