/**
 * Settles an AI Influencer row against the generation platform: copies
 * finished sheets to our storage, or marks the row failed and refunds the
 * credits. Used by the page's status poll and by the background job, so a
 * closed tab still ends in a saved character or a refund.
 */
import type { GenerationStatus } from "../video-studio/hf/generation/platform";

/** Renders that never finish are failed and refunded after this long. */
export const INFLUENCER_TIMEOUT_MS = 20 * 60 * 1000;

export type InfluencerRow = {
  id: string;
  userId: string;
  requestId: string | null;
  status: string;
  creditsCharged: number;
  createdAt: Date;
};

export type InfluencerSyncEntities = {
  AiInfluencer: {
    updateMany: (args: {
      where: { id: string; status: string };
      data: Record<string, unknown>;
    }) => Promise<{ count: number }>;
  };
  User: {
    update: (args: {
      where: { id: string };
      data: { credits: { increment: number } };
    }) => Promise<unknown>;
  };
};

export type InfluencerSyncDeps = {
  status: (requestId: string) => Promise<GenerationStatus>;
  /** Copies a provider URL to our storage; returns the URL to keep. */
  persistImage: (url: string, row: InfluencerRow, index: number) => Promise<string>;
  now?: () => number;
};

export type SyncOutcome = "PROCESSING" | "COMPLETED" | "FAILED";

function failureMessage(status: GenerationStatus): string {
  if (status.status === "nsfw") return "Blocked by the content filter. Try a different description.";
  if (status.status === "canceled") return "Canceled";
  const error = status.error;
  if (typeof error === "string" && error.trim()) return error.trim();
  if (error && typeof error === "object") {
    const detail = (error as { detail?: unknown; message?: unknown }).detail ??
      (error as { message?: unknown }).message;
    if (typeof detail === "string" && detail.trim()) return detail.trim();
  }
  return "Generation failed";
}

/** Marks a PROCESSING row FAILED once, and refunds what was charged. */
export async function failAndRefundInfluencer(
  row: InfluencerRow,
  error: string,
  entities: InfluencerSyncEntities
): Promise<boolean> {
  const { count } = await entities.AiInfluencer.updateMany({
    where: { id: row.id, status: "PROCESSING" },
    data: { status: "FAILED", error },
  });
  if (count > 0 && row.creditsCharged > 0) {
    await entities.User.update({
      where: { id: row.userId },
      data: { credits: { increment: row.creditsCharged } },
    });
  }
  return count > 0;
}

export async function syncInfluencer(
  row: InfluencerRow,
  entities: InfluencerSyncEntities,
  deps: InfluencerSyncDeps
): Promise<SyncOutcome> {
  if (row.status !== "PROCESSING") return row.status as SyncOutcome;
  const now = deps.now?.() ?? Date.now();

  if (!row.requestId) {
    await failAndRefundInfluencer(row, "Generation was never submitted.", entities);
    return "FAILED";
  }

  let status: GenerationStatus;
  try {
    status = await deps.status(row.requestId);
  } catch (error) {
    if (now - row.createdAt.getTime() > INFLUENCER_TIMEOUT_MS) {
      await failAndRefundInfluencer(row, "Generation timed out.", entities);
      return "FAILED";
    }
    // Transient poll error: try again on the next tick.
    return "PROCESSING";
  }

  if (status.status === "completed") {
    const images = status.images ?? [];
    if (!images.length) {
      await failAndRefundInfluencer(row, "The model finished without an image.", entities);
      return "FAILED";
    }
    const sheetUrls = await Promise.all(
      images.map(async (image, index) => {
        try {
          return await deps.persistImage(image.url, row, index);
        } catch (error) {
          console.warn("[influencer] Could not copy sheet to storage; keeping provider URL", error);
          return image.url;
        }
      })
    );
    const { count } = await entities.AiInfluencer.updateMany({
      where: { id: row.id, status: "PROCESSING" },
      data: { status: "COMPLETED", sheetUrls, selectedSheetUrl: sheetUrls[0], error: null },
    });
    return count > 0 ? "COMPLETED" : "PROCESSING";
  }

  if (["failed", "nsfw", "canceled"].includes(status.status)) {
    await failAndRefundInfluencer(row, failureMessage(status), entities);
    return "FAILED";
  }

  if (now - row.createdAt.getTime() > INFLUENCER_TIMEOUT_MS) {
    await failAndRefundInfluencer(row, "Generation timed out.", entities);
    return "FAILED";
  }
  return "PROCESSING";
}
