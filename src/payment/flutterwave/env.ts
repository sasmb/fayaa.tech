import * as z from "zod";

export const flutterwaveEnvSchema = z.object({
  PAYMENT_PROVIDER: z.enum(["stripe", "flutterwave"]).default("stripe"),
  FLUTTERWAVE_SECRET_KEY: z.string().default(""),
  FLUTTERWAVE_SECRET_HASH: z.string().default(""),
  FLUTTERWAVE_CURRENCY: z.enum(["NGN", "USD"]).default("NGN"),
  // An empty value means "not set": checkout then refuses instead of guessing a rate.
  FLUTTERWAVE_NGN_PER_USD: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.coerce.number().positive().optional(),
  ),
});
