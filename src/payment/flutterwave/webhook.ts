import { createHash, timingSafeEqual } from "node:crypto";
import express from "express";
import { env, type MiddlewareConfigFn } from "wasp/server";
import type { PaymentsWebhook } from "wasp/server/api";
import { fulfillTransaction, handleSubscriptionCancelled } from "./fulfillment";

/** All providers share one webhook URL, and Stripe and Paddle need the raw body. */
export const flutterwaveMiddlewareConfigFn: MiddlewareConfigFn = (
  middlewareConfig,
) => {
  middlewareConfig.delete("express.json");
  middlewareConfig.set(
    "express.raw",
    express.raw({ type: "application/json" }),
  );
  return middlewareConfig;
};

/**
 * Flutterwave retries (3 times, 30 minutes apart) on anything but a 200, so only
 * problems worth retrying return an error.
 */
export const flutterwaveWebhook: PaymentsWebhook = async (
  request,
  response,
  context,
) => {
  if (!isValidHash(request.get("verif-hash"), env.FLUTTERWAVE_SECRET_HASH)) {
    return response.status(401).json({ error: "Invalid signature" });
  }

  let payload: any;
  try {
    payload = JSON.parse(request.body.toString());
  } catch {
    return response.status(400).json({ error: "Invalid JSON" });
  }

  try {
    if (payload?.event === "charge.completed") {
      const transactionId = Number(payload.data?.id);
      if (Number.isSafeInteger(transactionId) && transactionId > 0) {
        const result = await fulfillTransaction(
          transactionId,
          context.entities,
        );
        if (result.status === "rejected") {
          console.error(
            `[flutterwave] Transaction ${transactionId} not granted: ${result.reason}`,
          );
        }
      }
    } else if (payload?.event === "subscription.cancelled") {
      const email = payload.data?.customer?.email;
      const planId = Number(payload.data?.plan?.id);
      if (typeof email === "string" && Number.isSafeInteger(planId)) {
        await handleSubscriptionCancelled(email, planId, context.entities);
      }
    }
    return response.status(200).json({ received: true });
  } catch (error) {
    console.error("[flutterwave] Webhook error:", error);
    return response.status(500).json({ error: "Error processing webhook" });
  }
};

/** Constant-time comparison. Never valid while no secret is configured. */
export function isValidHash(
  received: string | undefined,
  secret: string,
): boolean {
  if (!received || !secret) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(received), digest(secret));
}
