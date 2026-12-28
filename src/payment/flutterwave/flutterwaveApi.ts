import { env } from "wasp/server";

/**
 * Client for the few Flutterwave v3 endpoints we use. v3 is the version with
 * hosted checkout and payment plans (subscriptions).
 * https://developer.flutterwave.com/v3.0/docs
 */
const BASE_URL = "https://api.flutterwave.com/v3";
const TIMEOUT_MS = 20_000;

export interface FlutterwaveTransaction {
  id: number;
  tx_ref: string;
  amount: number;
  currency: string;
  status: string;
  payment_type?: string;
  created_at?: string;
  plan?: number | string | null;
  customer?: { email?: string | null } | null;
}

export interface FlutterwaveSubscription {
  id: number;
  plan: number;
  status: string;
  customer?: { customer_email?: string | null } | null;
}

interface FlutterwavePlan {
  id: number;
  name: string;
  amount: number;
  currency: string;
  interval: string;
  status: string;
}

async function request<T>(
  method: "GET" | "POST" | "PUT",
  path: string,
  body?: unknown,
): Promise<T> {
  if (!env.FLUTTERWAVE_SECRET_KEY) {
    throw new Error("FLUTTERWAVE_SECRET_KEY is not set on the server.");
  }
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${env.FLUTTERWAVE_SECRET_KEY}`,
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const json = (await response.json().catch(() => null)) as {
    status?: string;
    message?: string;
    data?: T;
  } | null;
  if (!response.ok || json?.status !== "success" || json.data == null) {
    throw new Error(
      `Flutterwave ${method} ${path.split("?")[0]} failed (${response.status}): ${json?.message ?? "no message"}`,
    );
  }
  return json.data;
}

export interface CreatePaymentLinkArgs {
  txRef: string;
  amount: number;
  currency: string;
  redirectUrl: string;
  email: string;
  description: string;
  flutterwavePlanId?: number;
}

async function createPaymentLink(args: CreatePaymentLinkArgs): Promise<string> {
  const { link } = await request<{ link: string }>("POST", "/payments", {
    tx_ref: args.txRef,
    amount: args.amount,
    currency: args.currency,
    redirect_url: args.redirectUrl,
    customer: { email: args.email },
    customizations: { title: "FAYAA", description: args.description },
    ...(args.flutterwavePlanId ? { payment_plan: args.flutterwavePlanId } : {}),
  });
  return link;
}

function verifyTransaction(id: number): Promise<FlutterwaveTransaction> {
  return request("GET", `/transactions/${id}/verify`);
}

/**
 * Finds or creates the recurring plan for a price. The amount is part of the
 * name, so changing prices makes a new plan and existing subscribers keep theirs.
 */
async function ensurePlan(args: {
  name: string;
  amount: number;
  currency: string;
  interval: "monthly" | "yearly";
}): Promise<number> {
  const name = `${args.name} ${args.currency} ${args.amount}`;
  const query = new URLSearchParams({
    status: "active",
    currency: args.currency,
    amount: String(args.amount),
  });
  const plans = await request<FlutterwavePlan[]>(
    "GET",
    `/payment-plans?${query}`,
  );
  const existing = plans.find(
    (plan) =>
      plan.name === name &&
      plan.status === "active" &&
      plan.interval === args.interval &&
      Number(plan.amount) === args.amount &&
      plan.currency === args.currency,
  );
  if (existing) return existing.id;
  const created = await request<FlutterwavePlan>("POST", "/payment-plans", {
    ...args,
    name,
  });
  return created.id;
}

async function listActiveSubscriptions(
  email: string,
): Promise<FlutterwaveSubscription[]> {
  const query = new URLSearchParams({ email, status: "active" });
  const subscriptions = await request<FlutterwaveSubscription[]>(
    "GET",
    `/subscriptions?${query}`,
  );
  return subscriptions.filter(
    (subscription) =>
      subscription.status === "active" &&
      normalizeEmail(subscription.customer?.customer_email) === email,
  );
}

async function cancelSubscription(id: number): Promise<void> {
  await request("PUT", `/subscriptions/${id}/cancel`);
}

/** Lower-cases, and drops the "ravesb_<hash>_" prefix Flutterwave adds in test mode. */
export function normalizeEmail(email: string | null | undefined): string {
  return (email ?? "")
    .trim()
    .toLowerCase()
    .replace(/^ravesb_[0-9a-z]+_/, "");
}

export const flutterwaveApi = {
  createPaymentLink,
  verifyTransaction,
  ensurePlan,
  listActiveSubscriptions,
  cancelSubscription,
};
