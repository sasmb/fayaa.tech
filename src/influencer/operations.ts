import { HttpError } from "wasp/server";
import type { AiInfluencer } from "wasp/entities";
import { randomUUID } from "crypto";
import * as fsPromises from "fs/promises";
import * as os from "os";
import * as path from "path";

import { getPublicUrlForS3Key, uploadLocalFileToS3 } from "../file-upload/s3Utils";
import { createPlatformClient, PlatformError } from "../video-studio/hf/generation/platform";
import { validateExternalMediaUrl } from "../video-studio/longVideoProcessor";
import { readServerCredentials } from "../video-studio/operations";
import {
  buildSheetPrompt,
  DesignError,
  MAX_NAME_LENGTH,
  parseDesign,
  randomSeed,
  SEED_MAX,
  suggestName,
  type InfluencerDesign,
} from "./design";
import {
  quoteFromEstimate,
  SHEET_BATCH_SIZES,
  type SheetQuote,
  SHEET_RESOLUTIONS,
  type SheetBatchSize,
  type SheetResolution,
} from "./pricing";
import { syncInfluencer, type InfluencerRow, type InfluencerSyncEntities } from "./sync";

/** Higgsfield Soul: the photoreal image model behind the character sheets. */
export const SHEET_MODEL_PATH = "higgsfield-ai/soul/standard";
/** Two panels side by side read best in a wide frame. */
export const SHEET_ASPECT_RATIO = "16:9";
const LIST_LIMIT = 60;
const MAX_IN_FLIGHT = 4;

type Ctx = {
  user?: { id: string } | null;
  entities: { User: any; AiInfluencer: any };
};

function requireUserId(context: Ctx): string {
  const id = context.user?.id;
  if (!id) throw new HttpError(401, "Sign in to create AI influencers.");
  return id;
}

export type CreateAiInfluencerInput = {
  design: unknown;
  name?: unknown;
  seed?: unknown;
  resolution?: unknown;
  batchSize?: unknown;
  referenceImageUrl?: unknown;
};

function parseCreateInput(args: CreateAiInfluencerInput): {
  design: InfluencerDesign;
  name: string;
  seed: number;
  resolution: SheetResolution;
  batchSize: SheetBatchSize;
  referenceImageUrl: string | null;
} {
  const design = parseDesign(args?.design);
  const rawName = typeof args?.name === "string" ? args.name.trim() : "";
  const name = (rawName || suggestName(design)).slice(0, MAX_NAME_LENGTH);
  const seed =
    typeof args?.seed === "number" && Number.isInteger(args.seed) && args.seed >= 1 && args.seed <= SEED_MAX
      ? args.seed
      : randomSeed();
  const resolution = SHEET_RESOLUTIONS.includes(args?.resolution as SheetResolution)
    ? (args.resolution as SheetResolution)
    : "720p";
  const batchSize = SHEET_BATCH_SIZES.includes(args?.batchSize as SheetBatchSize)
    ? (args.batchSize as SheetBatchSize)
    : 1;
  const referenceImageUrl =
    typeof args?.referenceImageUrl === "string" && args.referenceImageUrl.trim()
      ? args.referenceImageUrl.trim()
      : null;
  return { design, name, seed, resolution, batchSize, referenceImageUrl };
}

/** The Soul request for one sheet batch. Used for both the price estimate and the submit. */
function sheetRequestBody(input: {
  prompt: string;
  resolution: SheetResolution;
  batchSize: SheetBatchSize;
  seed?: number;
  referenceImageUrl?: string | null;
}): Record<string, unknown> {
  return {
    prompt: input.prompt,
    aspect_ratio: SHEET_ASPECT_RATIO,
    resolution: input.resolution,
    batch_size: input.batchSize,
    ...(input.seed ? { seed: input.seed } : {}),
    enhance_prompt: false,
    ...(input.referenceImageUrl ? { image_reference_url: input.referenceImageUrl } : {}),
  };
}

const QUOTE_TTL_MS = 10 * 60 * 1000;
const quoteCache = new Map<string, { usd: number | null; at: number }>();

/**
 * Asks Higgsfield what this request costs (POST /estimate/{model}) and turns
 * it into credits. The price depends on resolution, batch size and whether a
 * reference is attached, not on the prompt text, so answers are cached per
 * combination for a few minutes. Falls back to the static table if the
 * estimate endpoint is down or gives no number.
 */
async function quoteSheet(
  credentials: { apiKey: string; baseUrl: string } | null,
  input: { resolution: SheetResolution; batchSize: SheetBatchSize; referenceImageUrl?: string | null }
): Promise<SheetQuote> {
  if (!credentials) return quoteFromEstimate(null, input.resolution, input.batchSize);
  const key = `${input.resolution}|${input.batchSize}|${input.referenceImageUrl ? "ref" : "noref"}`;
  const cached = quoteCache.get(key);
  let usd: number | null;
  if (cached && Date.now() - cached.at < QUOTE_TTL_MS) {
    usd = cached.usd;
  } else {
    try {
      usd = await createPlatformClient(credentials).estimate(
        SHEET_MODEL_PATH,
        sheetRequestBody({
          prompt: "Character reference sheet of a virtual influencer.",
          resolution: input.resolution,
          batchSize: input.batchSize,
          referenceImageUrl: input.referenceImageUrl ? "https://example.com/reference.png" : null,
        })
      );
    } catch (error) {
      console.warn("[influencer] Higgsfield estimate failed; using fallback price", error);
      usd = null;
    }
    // Cache failures briefly too, so a down endpoint is not hit on every click.
    quoteCache.set(key, { usd, at: usd === null ? Date.now() - QUOTE_TTL_MS + 60_000 : Date.now() });
  }
  return quoteFromEstimate(usd, input.resolution, input.batchSize);
}

function readCredentialsOrNull(userId: string): { apiKey: string; baseUrl: string } | null {
  try {
    return readServerCredentials(userId);
  } catch {
    return null;
  }
}

/** Price shown on the Generate button before the user commits. */
export const getAiInfluencerQuote = async (
  args: { resolution?: unknown; batchSize?: unknown; hasReference?: unknown },
  context: Ctx
): Promise<SheetQuote> => {
  const userId = requireUserId(context);
  const resolution = SHEET_RESOLUTIONS.includes(args?.resolution as SheetResolution)
    ? (args.resolution as SheetResolution)
    : "720p";
  const batchSize = SHEET_BATCH_SIZES.includes(args?.batchSize as SheetBatchSize)
    ? (args.batchSize as SheetBatchSize)
    : 1;
  return quoteSheet(readCredentialsOrNull(userId), {
    resolution,
    batchSize,
    referenceImageUrl: args?.hasReference === true ? "ref" : null,
  });
};

/**
 * Charges credits, submits one character-sheet batch to Higgsfield Soul and
 * saves the row. Credits come back if the submit fails or the render fails.
 */
export const createAiInfluencer = async (
  args: CreateAiInfluencerInput,
  context: Ctx
): Promise<AiInfluencer> => {
  const userId = requireUserId(context);

  let input: ReturnType<typeof parseCreateInput>;
  try {
    input = parseCreateInput(args);
  } catch (error) {
    throw new HttpError(400, error instanceof DesignError ? error.message : "Invalid character design.");
  }
  if (input.referenceImageUrl) {
    try {
      await validateExternalMediaUrl(input.referenceImageUrl);
    } catch (error) {
      throw new HttpError(400, error instanceof Error ? error.message : "Invalid reference image.");
    }
  }

  let credentials: { apiKey: string; baseUrl: string };
  try {
    credentials = readServerCredentials(userId);
  } catch {
    throw new HttpError(503, "AI Influencer is not set up on this server yet. Please try again later.");
  }

  const inFlight = await context.entities.AiInfluencer.count({
    where: { userId, status: "PROCESSING" },
  });
  if (inFlight >= MAX_IN_FLIGHT) {
    throw new HttpError(429, "You already have characters rendering. Wait for one to finish.");
  }

  const prompt = buildSheetPrompt(input.design);
  const { credits: creditCost } = await quoteSheet(credentials, input);

  const dbUser = await context.entities.User.findUnique({
    where: { id: userId },
    select: { credits: true, isAdmin: true },
  });
  const { count: reserved } = await context.entities.User.updateMany({
    where: { id: userId, credits: { gte: creditCost } },
    data: { credits: { decrement: creditCost } },
  });
  if (reserved === 0 && !dbUser?.isAdmin) {
    throw new HttpError(
      402,
      `Not enough credits (${dbUser?.credits ?? 0} available, ${creditCost} needed). Buy credits on the Pricing page.`
    );
  }
  const creditsCharged = reserved > 0 ? creditCost : 0;
  const refund = async () => {
    if (creditsCharged > 0) {
      await context.entities.User.update({
        where: { id: userId },
        data: { credits: { increment: creditsCharged } },
      });
    }
  };

  let requestId: string;
  try {
    const queued = await createPlatformClient(credentials).submit(
      SHEET_MODEL_PATH,
      sheetRequestBody({ ...input, prompt })
    );
    requestId = queued.requestId;
  } catch (error) {
    await refund();
    if (error instanceof PlatformError && (error.status === 401 || error.status === 403)) {
      throw new HttpError(503, "AI Influencer is temporarily unavailable. Please try again later.");
    }
    throw new HttpError(
      error instanceof PlatformError && error.status < 500 ? 400 : 502,
      error instanceof Error ? error.message : "Could not start the character render."
    );
  }

  try {
    return await context.entities.AiInfluencer.create({
      data: {
        userId,
        name: input.name,
        design: input.design,
        prompt,
        seed: input.seed,
        resolution: input.resolution,
        batchSize: input.batchSize,
        referenceImageUrl: input.referenceImageUrl,
        model: SHEET_MODEL_PATH,
        requestId,
        status: "PROCESSING",
        sheetUrls: [],
        creditCost,
        creditsCharged,
      },
    });
  } catch (error) {
    await refund();
    throw error;
  }
};

export const getAiInfluencers = async (_args: void, context: Ctx): Promise<AiInfluencer[]> => {
  const userId = requireUserId(context);
  return context.entities.AiInfluencer.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: LIST_LIMIT,
  });
};

/** Copies a finished sheet to our bucket when it has a public URL, so it outlives the provider's 7-day link. */
export async function persistSheetImage(url: string, row: InfluencerRow, index: number): Promise<string> {
  await validateExternalMediaUrl(url);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Download failed (${response.status})`);
  const contentType = response.headers.get("content-type")?.split(";")[0]?.trim() || "image/png";
  const ext = contentType === "image/jpeg" ? "jpg" : contentType === "image/webp" ? "webp" : "png";
  const tmp = path.join(os.tmpdir(), `influencer-${row.id}-${index}-${randomUUID()}.${ext}`);
  try {
    await fsPromises.writeFile(tmp, Buffer.from(await response.arrayBuffer()));
    const uploaded = await uploadLocalFileToS3({
      filePath: tmp,
      fileName: `ai-influencer-${index + 1}.${ext}`,
      contentType,
      userId: row.userId,
    });
    // A signed URL expires, so keep the provider URL unless the bucket is public.
    return getPublicUrlForS3Key(uploaded.s3Key) ?? url;
  } finally {
    await fsPromises.rm(tmp, { force: true });
  }
}

export async function syncProcessingInfluencers(
  rows: InfluencerRow[],
  entities: InfluencerSyncEntities,
  credentials: { apiKey: string; baseUrl: string }
): Promise<void> {
  if (!rows.length) return;
  const client = createPlatformClient(credentials);
  await Promise.allSettled(
    rows.map((row) =>
      syncInfluencer(row, entities, {
        status: (requestId) => client.status(requestId),
        persistImage: persistSheetImage,
      })
    )
  );
}

/** Polled by the page while a render runs. */
export const syncAiInfluencers = async (_args: void, context: Ctx): Promise<void> => {
  const userId = requireUserId(context);
  const rows = await context.entities.AiInfluencer.findMany({
    where: { userId, status: "PROCESSING" },
    take: MAX_IN_FLIGHT * 2,
  });
  if (!rows.length) return;
  let credentials: { apiKey: string; baseUrl: string };
  try {
    credentials = readServerCredentials(userId);
  } catch {
    return;
  }
  await syncProcessingInfluencers(rows, context.entities, credentials);
};

export const updateAiInfluencer = async (
  args: { id?: unknown; name?: unknown; selectedSheetUrl?: unknown },
  context: Ctx
): Promise<AiInfluencer> => {
  const userId = requireUserId(context);
  if (typeof args?.id !== "string") throw new HttpError(400, "Missing character id.");
  const row = await context.entities.AiInfluencer.findFirst({ where: { id: args.id, userId } });
  if (!row) throw new HttpError(404, "Character not found.");

  const data: Record<string, unknown> = {};
  if (typeof args.name === "string") {
    const name = args.name.trim().slice(0, MAX_NAME_LENGTH);
    if (!name) throw new HttpError(400, "Give the character a name.");
    data.name = name;
  }
  if (typeof args.selectedSheetUrl === "string") {
    if (!row.sheetUrls.includes(args.selectedSheetUrl)) {
      throw new HttpError(400, "Pick one of this character's sheets.");
    }
    data.selectedSheetUrl = args.selectedSheetUrl;
  }
  return context.entities.AiInfluencer.update({ where: { id: row.id }, data });
};

export const deleteAiInfluencer = async (args: { id?: unknown }, context: Ctx): Promise<void> => {
  const userId = requireUserId(context);
  if (typeof args?.id !== "string") throw new HttpError(400, "Missing character id.");
  const row = await context.entities.AiInfluencer.findFirst({ where: { id: args.id, userId } });
  if (!row) throw new HttpError(404, "Character not found.");
  if (row.status === "PROCESSING") {
    throw new HttpError(409, "This character is still rendering. Delete it once it finishes.");
  }
  await context.entities.AiInfluencer.delete({ where: { id: row.id } });
};
