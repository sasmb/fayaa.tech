import { usdToCredits } from "../video-studio/pricing";

export const SHEET_RESOLUTIONS = ["720p", "1080p"] as const;
export type SheetResolution = (typeof SHEET_RESOLUTIONS)[number];

/** Soul accepts one image or a batch of four. */
export const SHEET_BATCH_SIZES = [1, 4] as const;
export type SheetBatchSize = (typeof SHEET_BATCH_SIZES)[number];

/**
 * Higgsfield's USD cost for one Soul image. The public API docs do not list
 * image prices, so these are conservative estimates: check them against the
 * Higgsfield API console and adjust here. Users pay this x PRICE_MARKUP.
 */
export const SOUL_USD_PER_IMAGE: Record<SheetResolution, number> = {
  "720p": 0.06,
  "1080p": 0.12,
};

/** Credits for a batch of character sheets. */
export function influencerSheetCredits(
  resolution: SheetResolution,
  batchSize: SheetBatchSize
): number {
  return usdToCredits(SOUL_USD_PER_IMAGE[resolution] * batchSize);
}
