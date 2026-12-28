import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { confirmFlutterwavePayment } from "wasp/client/operations";
import { Link, routes } from "wasp/client/router";

const ATTEMPTS = 10;
const INTERVAL_MS = 3000;

type View =
  | { state: "checking" | "slow" | "failed" | "cancelled" }
  | { state: "done"; credits: number }
  | { state: "error"; message: string };

/** Where Flutterwave sends buyers: ?status=…&tx_ref=…&transaction_id=… */
export function FlutterwaveReturnPage() {
  const [searchParams] = useSearchParams();
  const txRef = searchParams.get("tx_ref");
  const transactionId = Number(searchParams.get("transaction_id"));
  const canConfirm = !!txRef && transactionId > 0;
  const [view, setView] = useState<View>({
    state: canConfirm ? "checking" : "cancelled",
  });

  useEffect(() => {
    if (!canConfirm) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = async (n: number) => {
      let lastError: string | null = null;
      try {
        const result = await confirmFlutterwavePayment({
          transactionId,
          txRef: txRef!,
        });
        if (stopped) return;
        if (result.status === "fulfilled") {
          setView({ state: "done", credits: result.credits });
          return;
        }
        if (result.status === "failed") {
          setView({ state: "failed" });
          return;
        }
      } catch (error) {
        if (stopped) return;
        lastError = error instanceof Error ? error.message : "Unknown error";
      }
      if (n >= ATTEMPTS) {
        setView(
          lastError
            ? { state: "error", message: lastError }
            : { state: "slow" },
        );
        return;
      }
      timer = setTimeout(() => void attempt(n + 1), INTERVAL_MS);
    };
    void attempt(1);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [canConfirm, transactionId, txRef]);

  const { heading, body } = describe(view);
  const bought = view.state === "done" || view.state === "slow";
  return (
    <main className="mx-auto flex max-w-md flex-col gap-4 px-4 py-16 text-center">
      <h1 className="text-xl font-semibold">{heading}</h1>
      <p role="status">{body}</p>
      {view.state !== "checking" ? (
        <Link
          to={bought ? routes.StudioRoute.to : routes.PricingPageRoute.to}
          className="underline"
        >
          {bought ? "Go to the studio" : "Back to pricing"}
        </Link>
      ) : null}
    </main>
  );
}

function describe(view: View): { heading: string; body: string } {
  switch (view.state) {
    case "checking":
      return {
        heading: "Confirming your payment",
        body: "This usually takes a few seconds.",
      };
    case "done":
      return {
        heading: "Payment successful",
        body: `Your balance is now ${view.credits.toLocaleString(
          "en-US",
        )} credits.`,
      };
    case "slow":
      return {
        heading: "Your payment is still processing",
        body: "Bank transfers can take a few minutes. Your credits will appear as soon as it clears.",
      };
    case "failed":
      return {
        heading: "Payment failed",
        body: "Flutterwave reported that this payment did not go through. No credits were added.",
      };
    case "cancelled":
      return {
        heading: "Payment not completed",
        body: "No payment was made.",
      };
    case "error":
      return {
        heading: "We couldn't confirm your payment",
        body: `${view.message} If you were charged, contact support and we'll sort it out.`,
      };
  }
}
