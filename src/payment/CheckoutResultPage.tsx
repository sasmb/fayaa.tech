import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { confirmCheckoutSession } from "wasp/client/operations";
import { Link, routes } from "wasp/client/router";
import { CheckoutResult } from "./checkoutResult";

const REDIRECT_DELAY_MS = 4000;
/** How long to keep asking Stripe before leaving it to the webhook. */
const CONFIRM_ATTEMPTS = 10;
const CONFIRM_INTERVAL_MS = 2000;

export { CheckoutResult };

type Activation =
  | { state: "checking" }
  | { state: "active"; credits: number }
  | { state: "slow" }
  | { state: "error"; message: string };

export function CheckoutResultPage() {
  const navigate = useNavigate();
  const [urlSearchParams] = useSearchParams();
  const status = urlSearchParams.get("status");
  const sessionId = urlSearchParams.get("session_id");
  const [activation, setActivation] = useState<Activation>({ state: "checking" });

  // On success, confirm the payment with Stripe right away so the buyer gets
  // access now instead of waiting for the webhook.
  useEffect(() => {
    if (status !== CheckoutResult.Success || !sessionId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = async (n: number) => {
      try {
        const result = await confirmCheckoutSession({ sessionId });
        if (cancelled) return;
        if (result.status === "fulfilled") {
          setActivation({ state: "active", credits: result.credits });
          timer = setTimeout(() => navigate(routes.StudioRoute.to), REDIRECT_DELAY_MS);
          return;
        }
      } catch (err) {
        if (cancelled) return;
        if (n >= CONFIRM_ATTEMPTS) {
          setActivation({
            state: "error",
            message: err instanceof Error ? err.message : "Could not confirm the payment.",
          });
          return;
        }
      }
      if (n >= CONFIRM_ATTEMPTS) {
        setActivation({ state: "slow" });
        return;
      }
      timer = setTimeout(() => void attempt(n + 1), CONFIRM_INTERVAL_MS);
    };
    void attempt(1);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [status, sessionId, navigate]);

  // Canceled (or an old success link without a session id): back to the account page.
  useEffect(() => {
    if (status === CheckoutResult.Success && sessionId) return;
    const id = setTimeout(() => navigate(routes.AccountRoute.to), REDIRECT_DELAY_MS);
    return () => clearTimeout(id);
  }, [status, sessionId, navigate]);

  if (
    status === null ||
    (status !== CheckoutResult.Success && status !== CheckoutResult.Canceled)
  ) {
    return <Link to={routes.AccountRoute.to} />;
  }

  let heading = "😢 Payment Canceled.";
  let body = `You will be redirected to your account page in ${REDIRECT_DELAY_MS / 1000} seconds...`;
  if (status === CheckoutResult.Success) {
    heading = "🥳 Payment Successful!";
    if (!sessionId) {
      body = "Your access is being activated. You will be redirected to your account page shortly.";
    } else if (activation.state === "checking") {
      body = "Activating your access…";
    } else if (activation.state === "active") {
      body = `You're all set. Your balance is ${activation.credits.toLocaleString("en-US")} credits. Taking you to the studio…`;
    } else if (activation.state === "slow") {
      body = "Stripe is still finishing your payment. Your credits will appear within a minute; you can head to the studio now.";
    } else {
      body = `${activation.message} If you were charged, your credits will still arrive shortly. Contact support if they don't.`;
    }
  }

  return (
    <div className="mt-10 flex flex-col items-stretch sm:mx-6 sm:items-center">
      <div className="flex flex-col gap-4 px-4 py-8 text-center shadow-xl ring-1 ring-gray-900/10 sm:max-w-md sm:rounded-lg sm:px-10 dark:ring-gray-100/10">
        <h1 className="text-xl font-semibold">{heading}</h1>
        <span>{body}</span>
        {status === CheckoutResult.Success && activation.state !== "checking" ? (
          <Link to={routes.StudioRoute.to} className="underline">
            Go to the studio
          </Link>
        ) : null}
      </div>
    </div>
  );
}
