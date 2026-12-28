import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("wasp/server", () => ({
  env: { FLUTTERWAVE_SECRET_KEY: "FLWSECK_TEST-x" },
}));

import { normalizeEmail } from "./flutterwaveApi";
import { fulfillTransaction, handleSubscriptionCancelled } from "./fulfillment";
import { isValidHash } from "./webhook";

const PAID_AT = "2027-01-05T10:00:00.000Z";

const packCheckout = {
  id: "c1",
  userId: "u1",
  txRef: "fayaa_1",
  planId: "credits_starter",
  amount: 18000,
  currency: "NGN",
  customerEmail: "ada@example.com",
  flutterwavePlanId: null as number | null,
  paidAt: null as Date | null,
};
const planCheckout = {
  ...packCheckout,
  id: "c2",
  txRef: "fayaa_2",
  planId: "plus_monthly",
  amount: 73500,
  flutterwavePlanId: 77,
};

const packPayment = {
  id: 900,
  tx_ref: "fayaa_1",
  amount: 18000,
  currency: "NGN",
  status: "successful",
  payment_type: "bank_transfer",
  created_at: PAID_AT,
  customer: { email: "ada@example.com" },
};

/** Mirrors the two Prisma delegates, including the unique Payment.externalId. */
function fakeEntities(checkouts: (typeof packCheckout)[]) {
  const user = {
    credits: 30,
    subscriptionPlan: null as string | null,
    subscriptionStatus: null as string | null,
  };
  const payments: any[] = [];
  const entities = {
    User: {
      update: vi.fn(async ({ data }: any) => {
        const payment = data.payments.create;
        if (payments.some((p) => p.externalId === payment.externalId)) {
          throw Object.assign(new Error("Unique"), { code: "P2002" });
        }
        payments.push(payment);
        user.credits += data.credits.increment;
        if (data.subscriptionPlan) {
          user.subscriptionPlan = data.subscriptionPlan;
          user.subscriptionStatus = data.subscriptionStatus;
        }
        const { where, data: patch } = data.flutterwaveCheckouts.update;
        Object.assign(checkouts.find((c) => c.id === where.id)!, patch);
      }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        if (user.subscriptionPlan === where.subscriptionPlan) {
          Object.assign(user, data);
        }
      }),
    },
    FlutterwaveCheckout: {
      findUnique: vi.fn(
        async ({ where }: any) =>
          checkouts.find((c) => c.txRef === where.txRef) ?? null,
      ),
      findFirst: vi.fn(
        async ({ where }: any) =>
          checkouts.find(
            (c) =>
              c.customerEmail === where.customerEmail &&
              c.paidAt &&
              (typeof where.flutterwavePlanId === "number"
                ? c.flutterwavePlanId === where.flutterwavePlanId
                : c.flutterwavePlanId !== null) &&
              (where.amount === undefined || c.amount === where.amount),
          ) ?? null,
      ),
    },
  };
  return { entities: entities as any, user, payments };
}

function flutterwaveReturns(data: unknown) {
  vi.mocked(fetch).mockImplementation(
    async () => new Response(JSON.stringify({ status: "success", data })),
  );
}

beforeEach(() => vi.stubGlobal("fetch", vi.fn()));
afterEach(() => vi.unstubAllGlobals());

describe("Flutterwave payments", () => {
  it("grants a paid credit pack once, however often it is delivered", async () => {
    const { entities, user, payments } = fakeEntities([{ ...packCheckout }]);
    flutterwaveReturns(packPayment);
    const first = await fulfillTransaction(900, entities);
    const second = await fulfillTransaction(900, entities);
    expect([first.status, second.status]).toEqual(["fulfilled", "fulfilled"]);
    expect(user.credits).toBe(30 + 360);
    expect(payments).toEqual([
      expect.objectContaining({
        provider: "flutterwave",
        externalId: "flw_900",
        amountCents: 1_800_000,
        currency: "ngn",
        creditsGranted: 360,
      }),
    ]);
  });

  it.each([
    ["underpaid", { amount: 100 }, "rejected"],
    ["paid in another currency", { currency: "GHS" }, "rejected"],
    ["for an unknown reference", { tx_ref: "other-shop" }, "rejected"],
    ["failed", { status: "failed" }, "failed"],
    ["pending", { status: "pending" }, "pending"],
  ])("grants nothing when %s", async (_name, change, status) => {
    const { entities, user } = fakeEntities([{ ...packCheckout }]);
    flutterwaveReturns({ ...packPayment, ...change });
    expect((await fulfillTransaction(900, entities)).status).toBe(status);
    expect(user.credits).toBe(30);
  });

  it("won't confirm someone else's checkout from the return page", async () => {
    const { entities, user } = fakeEntities([{ ...packCheckout }]);
    flutterwaveReturns(packPayment);
    const asOther = { userId: "u2", txRef: "fayaa_1" };
    const wrongRef = { userId: "u1", txRef: "fayaa_9" };
    for (const owner of [asOther, wrongRef]) {
      expect((await fulfillTransaction(900, entities, owner)).status).toBe(
        "rejected",
      );
    }
    expect(user.credits).toBe(30);
  });

  it.each([
    ["the same reference", { tx_ref: "fayaa_2" }],
    ["a new reference and the plan id", { tx_ref: "auto-1", plan: 77 }],
    ["a new reference and no plan id", { tx_ref: "auto-1" }],
  ])("grants renewals that arrive with %s", async (_name, change) => {
    const { entities, user } = fakeEntities([{ ...planCheckout }]);
    const payment = {
      ...packPayment,
      tx_ref: "fayaa_2",
      amount: 73500,
      payment_type: "card",
    };
    flutterwaveReturns(payment);
    await fulfillTransaction(900, entities);
    expect(user).toMatchObject({
      credits: 30 + 1470,
      subscriptionPlan: "plus_monthly",
      subscriptionStatus: "active",
    });
    flutterwaveReturns({ ...payment, id: 901, ...change });
    await fulfillTransaction(901, entities);
    expect(user.credits).toBe(30 + 1470 * 2);
  });

  it("ends the plan on cancellation unless a subscription is still active", async () => {
    const { entities, user } = fakeEntities([
      { ...planCheckout, paidAt: new Date(PAID_AT) },
    ]);
    user.subscriptionPlan = "plus_monthly";
    user.subscriptionStatus = "active";
    flutterwaveReturns([
      {
        id: 5,
        plan: 77,
        status: "active",
        customer: { customer_email: "ada@example.com" },
      },
    ]);
    await handleSubscriptionCancelled("Ada@example.com", 77, entities);
    expect(user.subscriptionStatus).toBe("active");
    flutterwaveReturns([]);
    await handleSubscriptionCancelled("Ada@example.com", 77, entities);
    expect(user.subscriptionStatus).toBe("deleted");
  });
});

describe("webhook hash and emails", () => {
  it("accepts only the configured hash, and nothing when none is set", () => {
    expect(isValidHash("s3cret", "s3cret")).toBe(true);
    expect(isValidHash("wrong", "s3cret")).toBe(false);
    expect(isValidHash(undefined, "s3cret")).toBe(false);
    expect(isValidHash("", "")).toBe(false);
  });

  it("removes the test-mode email prefix", () => {
    expect(normalizeEmail("ravesb_30b1c2ff_Ada@Example.com")).toBe(
      "ada@example.com",
    );
  });
});
