import { usdToCredits } from "../video-studio/pricing";

export const SHEET_RESOLUTIONS = ["720p", "1080p"] as const;
export type SheetResolution = (typeof SHEET_RESOLUTIONS)[number];

/** Soul accepts one image or a batch of four. */
export const SHEET_BATCH_SIZES = [1, 4] as const;
export type SheetBatchSize = (typeof SHEET_BATCH_SIZES)[number];

/**
 * Fallback USD cost per Soul image, used only when Higgsfield's estimate
 * endpoint (POST /estimate/{model}) does not answer. The live estimate is the
 * real price for the account; these are deliberately on the high side so a
 * fallback charge never sells a render below cost.
 */
export const SOUL_FALLBACK_USD_PER_IMAGE: Record<SheetResolution, number> = {
  "720p": 0.1,
  "1080p": 0.15,
};

/** Fallback credits for a batch of character sheets (provider USD x markup). */
export function influencerSheetCredits(
  resolution: SheetResolution,
  batchSize: SheetBatchSize
): number {
  return usdToCredits(SOUL_FALLBACK_USD_PER_IMAGE[resolution] * batchSize);
}

export type SheetQuote = {
  credits: number;
  /** "live": from Higgsfield's estimate for this request. "fallback": the table above. */
  source: "live" | "fallback";
};

/** Credits for a provider USD estimate, or the fallback table when there is none. */
export function quoteFromEstimate(
  usd: number | null,
  resolution: SheetResolution,
  batchSize: SheetBatchSize
): SheetQuote {
  return usd !== null && usd > 0
    ? { credits: usdToCredits(usd), source: "live" }
    : { credits: influencerSheetCredits(resolution, batchSize), source: "fallback" };
}
