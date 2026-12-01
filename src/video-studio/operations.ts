import { randomUUID } from "node:crypto";
import { HttpError } from "wasp/server";
import type { File, LongVideoJob, VideoTask } from "wasp/entities";
import {
  getDownloadFileSignedURLFromS3,
  uploadLocalFileToS3,
} from "../file-upload/s3Utils";
import { getCuratedHomepageStorageKeys } from "../landing-page/homepageConfig";
import {
  estimateLongVideoPlan,
  MIN_CLIP_DURATION_SEC,
  summarizeLongVideoPieces,
  type LongVideoPieceState,
  segmentCredits,
} from "./longVideoPlanning";
import {
  defaultLongVideoMediaOps,
  failAndRefundLongVideoJob,
  keepLongVideoPreviewOnly,
  frameCarryoverEnabled,
  processLongVideoJobSplit,
  submitRemainingLongVideoSegments,
  syncLongVideoJob,
  validateExternalMediaUrl,
} from "./longVideoProcessor";
import {
  createMuapiClient,
  readMuapiApiKey,
  warnOnLowMuapiBalance,
} from "./muapi";
import {
  clampSeedanceDuration,
  estimateSeedancePlan,
  normalizeSeedanceAspectRatio,
  SEEDANCE_MAX_TOTAL_SEC,
  SEEDANCE_MIN_DURATION_SEC,
  SEEDANCE_MODEL_ID,
  SEEDANCE_VARIANT,
} from "./seedancePlanning";
import { startSeedanceJob, syncSeedanceJob } from "./seedanceProcessor";
import { getModel, parseSettings } from "./hf/generation/catalog";
import type { GenerationPlane } from "./hf/generation/catalog/types";
import { urls } from "./hf/generation/catalog/mappers";
import {
  MissingCredentialsError,
  parseCredentialInput,
} from "./hf/generation/credentials";
import {
  createPlatformClient,
  PlatformError,
  type GenerationStatus,
  type QueuedGeneration,
  type StatusResult,
} from "./hf/generation/platform";
import { toPlatform } from "./hf/generation/to-platform";
import {
  requireUploadContentType,
  type UploadTicket,
} from "./hf/generation/upload-contract";
import {
  resolvePublicHomepageShowcase,
  setFilePublicVisibility,
  setVideoTaskPublicVisibility,
  type PublicHomepageShowcasePayload,
  type ToggleFilePublicInput,
  type ToggleVideoPublicInput,
} from "./showcaseService";
import {
  creditCostForResolution,
  failVideoTaskAndRefund,
  higgsfieldOutcome,
  providerRequestIdOf,
  providerUsdForRender,
  settleVideoTask,
  syncVideoTaskStatus,
  type ProviderOutcome,
  type SettleHooks,
} from "./taskSync";
import { refundCredits, reserveRenderCredits } from "../credits/ledger";
import { creditsToProviderCents } from "./pricing";
import { providerWalletPaused, recordProviderWalletEmpty } from "../credits/providerWallet";

const DEFAULT_HF_BASE_URL = "https://api.higgsfield.ai";
const customCredentialsByScope = new Map<string, string>();

function credentialScope(userId?: string): string {
  return userId ?? "default";
}

/**
 * The platform key (HF_CREDENTIALS) pays for every render. An admin may override
 * it for their own session only (kept in memory, lost on restart). There is no
 * shared "default" slot any more: a key saved by one person is never used for
 * anyone else's renders.
 */
function readStoredApiKey(userId?: string): string | null {
  const custom = userId ? customCredentialsByScope.get(credentialScope(userId)) : undefined;
  if (custom && custom.trim()) return custom.trim();
  const envKey = process.env.HF_CREDENTIALS?.trim();
  return envKey ? envKey : null;
}

function readServerCredentials(userId?: string): {
  apiKey: string;
  baseUrl: string;
} {
  const apiKey = readStoredApiKey(userId);
  if (!apiKey) throw new MissingCredentialsError();
  const baseUrl = (
    process.env.HF_API_BASE_URL || DEFAULT_HF_BASE_URL
  ).trim();
  return { apiKey, baseUrl };
}

function parseRequestIds(data: unknown): string[] {
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    throw new HttpError(400, "Invalid status payload");
  }
  const requestIds = (data as { requestIds?: unknown }).requestIds;
  if (!Array.isArray(requestIds) || requestIds.length === 0) {
    throw new HttpError(400, "Invalid request ids");
  }
  return requestIds.map((requestId) => {
    if (typeof requestId !== "string" || !requestId) {
      throw new HttpError(400, "Invalid request id");
    }
    return requestId;
  });
}

// ============================================================================
// HIGGSFIELD APP-TEMPLATES OPERATIONS (Genjutsu Studio)
// ============================================================================

export const hfSavePlatformCredentials = async (
  args: unknown,
  context: { user?: { id: string; isAdmin?: boolean } | null }
): Promise<void> => {
  if (!context.user?.id || !context.user.isAdmin) {
    throw new HttpError(403, "Only the FAYAA owner can change the render API key.");
  }
  try {
    const { apiKey } = parseCredentialInput(args);
    customCredentialsByScope.set(credentialScope(context.user?.id), apiKey);
  } catch (err: unknown) {
    throw new HttpError(
      400,
      err instanceof Error ? err.message : "Enter an API key"
    );
  }
};

export const hfClearPlatformCredentials = async (
  _args: void,
  context: { user?: { id: string } | null }
): Promise<void> => {
  customCredentialsByScope.delete(credentialScope(context.user?.id));
};

export const hfHasPlatformCredentials = async (
  _args: void,
  context: { user?: { id: string } | null }
): Promise<boolean> => {
  return readStoredApiKey(context.user?.id) !== null;
};

export const hfCreateUploadTicket = async (
  args: { contentType?: unknown },
  context: { user?: { id: string } | null }
): Promise<UploadTicket> => {
  let contentType: string;
  try {
    contentType = requireUploadContentType(args?.contentType);
  } catch (err: unknown) {
    throw new HttpError(
      400,
      err instanceof Error
        ? err.message
        : "Unsupported file type. Use JPEG, PNG, WebP, GIF, MP4, or WAV."
    );
  }

  let credentials: { apiKey: string; baseUrl: string };
  try {
    credentials = readServerCredentials(context.user?.id);
  } catch {
    throw new HttpError(
      401,
      "Connect your Higgsfield API key in the sidebar before uploading."
    );
  }

  try {
    return await createPlatformClient(credentials).createUpload(contentType);
  } catch (error) {
    const status = error instanceof PlatformError ? error.status : 502;
    if (status === 401 || status === 403) {
      throw new HttpError(
        status,
        "Higgsfield rejected your API key. Update it in the sidebar and try again."
      );
    }
    if (status === 429) {
      throw new HttpError(
        429,
        "Higgsfield upload rate limit reached. Wait a moment and try again."
      );
    }
    throw new HttpError(
      502,
      "Could not prepare reference upload with Higgsfield. Try again."
    );
  }
};

/** Higgsfield refuses work when the platform's API wallet can't pay for it. */
function isProviderWalletError(err: unknown): boolean {
  if (!(err instanceof PlatformError)) return false;
  if (err.status === 402) return true;
  const text = `${err.message} ${JSON.stringify(err.body ?? "")}`.toLowerCase();
  return /insufficient|not enough|balance|credits|payment required|top up|quota/.test(text);
}

/**
 * Turns a provider error into what the person sees. Customers never see the
 * platform's own wallet or key problems as "your" problem; admins see the raw
 * provider message so they can fix it.
 */
function providerErrorToHttp(err: unknown, isAdmin: boolean): HttpError {
  const status = err instanceof PlatformError ? err.status : 502;
  const raw = err instanceof Error ? err.message : "Platform submission failed";
  if (isProviderWalletError(err)) {
    console.error(`[provider-wallet] Higgsfield refused a render for lack of API balance: ${raw}`);
    return new HttpError(
      503,
      isAdmin
        ? `Higgsfield API wallet can't pay for this render: ${raw}. Top up the API balance at cloud.higgsfield.ai (separate from the Higgsfield web plan).`
        : "Rendering is briefly paused while we top up capacity. You were not charged. Please try again in a few minutes."
    );
  }
  if (status === 401 || status === 403) {
    console.error(`[provider-key] Higgsfield rejected the platform API key (${status}): ${raw}`);
    return new HttpError(
      503,
      isAdmin
        ? `Higgsfield rejected the server API key (${status}): ${raw}. Check HF_CREDENTIALS on the server.`
        : "Rendering is temporarily unavailable. You were not charged. Please try again shortly."
    );
  }
  if (status === 429) {
    return new HttpError(429, "Higgsfield is busy right now. You were not charged. Try again in a moment.");
  }
  if (status >= 400 && status < 500) {
    // Validation problems with the request itself are useful to the person.
    return new HttpError(400, `${raw} You were not charged.`);
  }
  return new HttpError(502, `Higgsfield could not start this render. You were not charged. (${raw})`);
}

const PROVIDER_WALLET_PAUSED_MESSAGE =
  "Rendering is briefly paused while we top up capacity. You were not charged. Please try again in a few minutes.";

/** Settle hooks that trip the provider-wallet breaker and alert the admins. */
export function walletHooks(entities: { Logs?: any }): SettleHooks {
  return {
    onProviderWalletEmpty: (message) => recordProviderWalletEmpty(entities.Logs, message),
  };
}

function resubmitterFor(credentials: { apiKey: string; baseUrl: string }) {
  const client = createPlatformClient(credentials);
  return (modelPath: string, body: Record<string, unknown>) =>
    client.submit(modelPath, body);
}

/** Server-side resubmitter for the background job and other callers without a user key. */
export function serverResubmitter() {
  const apiKey = process.env.HF_CREDENTIALS?.trim();
  if (!apiKey) return undefined;
  const baseUrl = (process.env.HF_API_BASE_URL || DEFAULT_HF_BASE_URL).trim();
  return resubmitterFor({ apiKey, baseUrl });
}

interface StartRenderInput {
  path: string;
  body: Record<string, unknown>;
  credits: number;
  providerUsd: number;
  resolution: string;
  prompt: string | null;
  sourceVideoUrl: string;
  referenceImageUrls: string[];
}

/**
 * Charges the user (never admins), submits to Higgsfield, and records the task.
 * If the submit fails the charge is refunded in the same request.
 */
async function startRender(
  input: StartRenderInput,
  context: { user?: { id: string } | null; entities: { User: any; VideoTask: any; Logs?: any } }
): Promise<QueuedGeneration> {
  const userId = context.user?.id;
  if (!userId) {
    throw new HttpError(401, "Please sign in or create an account to generate videos.");
  }

  let credentials: { apiKey: string; baseUrl: string };
  try {
    credentials = readServerCredentials(userId);
  } catch {
    console.error("[provider-key] HF_CREDENTIALS is not set on the server.");
    throw new HttpError(503, "Rendering is temporarily unavailable. Please try again shortly.");
  }

  const dbUser = await context.entities.User.findUnique({
    where: { id: userId },
    select: { isAdmin: true },
  });
  // Owner wallet known empty: refuse BEFORE charging. Admins may still try, to check a top-up.
  if (!dbUser?.isAdmin && (await providerWalletPaused(context.entities))) {
    throw new HttpError(503, PROVIDER_WALLET_PAUSED_MESSAGE);
  }

  const taskId = randomUUID();
  const providerCostCents = Math.round(input.providerUsd * 100);
  const reserve = await reserveRenderCredits(context.entities.User, userId, input.credits, {
    refType: "video_task",
    refId: taskId,
    providerCostCents,
    note: input.path,
  });
  if (!reserve.ok) {
    throw new HttpError(
      402,
      `Insufficient credits (${reserve.balance} available, ${input.credits} needed). Please subscribe to a plan or buy credits on the Pricing page to generate videos.`
    );
  }

  let queued: QueuedGeneration;
  try {
    queued = await createPlatformClient(credentials).submit(input.path, input.body);
  } catch (err: unknown) {
    await refundCredits(context.entities.User, userId, reserve.charged, {
      refType: "video_task",
      refId: taskId,
      note: `Provider refused submit: ${err instanceof Error ? err.message : String(err)}`,
    });
    throw providerErrorToHttp(err, reserve.isAdmin);
  }

  await context.entities.VideoTask.create({
    data: {
      id: taskId,
      userId,
      provider: "HIGGSFIELD",
      model: input.path,
      requestId: queued.requestId,
      prompt: input.prompt,
      sourceVideoUrl: input.sourceVideoUrl,
      referenceImageUrls: input.referenceImageUrls,
      resolution: input.resolution,
      status: "PROCESSING",
      creditCost: input.credits,
      creditsCharged: reserve.charged,
      attempts: 1,
      requestBody: input.body,
    },
  });

  return queued;
}

export const hfSubmitGeneration = async (
  plane: GenerationPlane,
  context: {
    user?: { id: string } | null;
    entities: {
      User: any;
      VideoTask: any;
    };
  }
): Promise<QueuedGeneration> => {
  let parsed: GenerationPlane;
  let path: string;
  let body: Record<string, unknown>;
  try {
    if (plane.model === SEEDANCE_MODEL_ID) {
      throw new Error("Seedance videos are made with submitSeedanceVideo.");
    }
    const model = getModel(plane.model);
    parsed = {
      ...plane,
      settings: parseSettings(model, plane.settings),
    };
    const req = toPlatform(parsed);
    path = req.path;
    body = req.body;
  } catch (err: unknown) {
    throw new HttpError(
      400,
      err instanceof Error ? err.message : "Invalid generation parameters"
    );
  }

  const resolution =
    typeof parsed.settings.resolution === "string"
      ? parsed.settings.resolution
      : "720p";
  const variant =
    typeof parsed.settings.variant === "string"
      ? parsed.settings.variant
      : path;
  const durationSec =
    typeof parsed.settings.duration === "number"
      ? parsed.settings.duration
      : 5;

  return startRender(
    {
      path,
      body,
      credits: creditCostForResolution(resolution, variant, durationSec),
      providerUsd: providerUsdForRender(resolution, variant, durationSec),
      resolution,
      prompt: parsed.prompt.text.trim() || null,
      sourceVideoUrl: urls(parsed, "source")[0] ?? urls(parsed, "video")[0] ?? "",
      referenceImageUrls: [...urls(parsed, "reference"), ...urls(parsed, "start")],
    },
    context
  );
};

/** Maps the platform client's status shape to a settle outcome. */
function outcomeFromStatus(status: GenerationStatus): ProviderOutcome {
  return higgsfieldOutcome({
    status: status.status,
    video: status.video,
    images: status.images,
    error: status.error,
  });
}

/** What the studio sees for a task after the server has applied the provider status. */
function clientStatusFor(task: VideoTask, requestId: string): StatusResult {
  if (task.status === "COMPLETED" && task.outputVideoUrl) {
    return { requestId, status: { status: "completed", requestId, video: { url: task.outputVideoUrl } } };
  }
  if (task.status === "FAILED") {
    return {
      requestId,
      status: {
        status: task.error === "Canceled" ? "canceled" : "failed",
        requestId,
        error: task.error ?? "Generation failed",
      },
    };
  }
  return { requestId, status: { status: "in_progress", requestId } };
}

export const hfGetGenerationStatuses = async (
  data: unknown,
  context: {
    user?: { id: string; isAdmin?: boolean } | null;
    entities: {
      User: any;
      VideoTask: any;
      Logs?: any;
    };
  }
): Promise<StatusResult[]> => {
  const requestIds = parseRequestIds(data);
  const credentials = readServerCredentials(context.user?.id);
  const client = createPlatformClient(credentials);
  const resubmit = resubmitterFor(credentials);

  return Promise.all(
    requestIds.map(async (requestId): Promise<StatusResult> => {
      const task: VideoTask | null = await context.entities.VideoTask.findUnique({
        where: { requestId },
      });
      if (task && context.user && task.userId !== context.user.id && !context.user.isAdmin) {
        return { requestId, error: "Not found" };
      }
      if (task && task.status !== "PROCESSING") {
        return clientStatusFor(task, requestId);
      }

      try {
        const status = await client.status(task ? providerRequestIdOf(task) : requestId);
        if (!task) return { requestId, status };
        await settleVideoTask(
          context.entities.VideoTask,
          task,
          outcomeFromStatus(status),
          resubmit,
          walletHooks(context.entities)
        );
        const fresh: VideoTask =
          (await context.entities.VideoTask.findUnique({ where: { id: task.id } })) ?? task;
        // A finished render: hand back the provider's own payload (videos and images).
        if (fresh.status === "COMPLETED" && status.status === "completed") {
          return { requestId, status: { ...status, requestId } };
        }
        return clientStatusFor(fresh, requestId);
      } catch (caught) {
        // A transient upstream error (network, 5xx, 429) keeps the run in progress.
        const isTransient =
          !(caught instanceof PlatformError) ||
          caught.status >= 500 ||
          caught.status === 429;
        if (isTransient && (!task || task.status === "PROCESSING")) {
          return { requestId, status: { status: "in_progress", requestId } };
        }
        return {
          requestId,
          error: caught instanceof Error ? caught.message : String(caught),
        };
      }
    })
  );
};

export const hfCancelGeneration = async (
  data: unknown,
  context: {
    user?: { id: string; isAdmin?: boolean } | null;
    entities: {
      User: any;
      VideoTask: any;
    };
  }
): Promise<void> => {
  const [requestId] = parseRequestIds(data);
  const task: VideoTask | null = await context.entities.VideoTask.findUnique({
    where: { requestId: requestId! },
  });
  if (task && context.user && task.userId !== context.user.id && !context.user.isAdmin) {
    throw new HttpError(403, "Forbidden");
  }
  const client = createPlatformClient(readServerCredentials(context.user?.id));
  await client.cancel(task ? providerRequestIdOf(task) : requestId!).catch((err: unknown) => {
    // Running renders can't be canceled upstream; the refund below still applies.
    console.warn(`[hfCancelGeneration] Provider cancel failed for ${requestId}:`, err);
  });
  if (task && task.status === "PROCESSING") {
    await failVideoTaskAndRefund(context.entities.VideoTask, task, "Canceled");
  }
};

/**
 * "Try again" on a failed render. The failed attempt was already refunded, so
 * this is a normal new render with the exact same settings and inputs.
 */
export const retryVideoTask = async (
  args: { requestId?: unknown },
  context: { user?: { id: string; isAdmin?: boolean } | null; entities: { User: any; VideoTask: any } }
): Promise<QueuedGeneration> => {
  if (!context.user?.id) throw new HttpError(401, "Authentication required");
  const requestId = typeof args?.requestId === "string" ? args.requestId : "";
  if (!requestId) throw new HttpError(400, "Missing request id");
  const task: VideoTask | null = await context.entities.VideoTask.findUnique({ where: { requestId } });
  if (!task || (task.userId !== context.user.id && !context.user.isAdmin)) {
    throw new HttpError(404, "Render not found.");
  }
  if (task.status !== "FAILED") {
    throw new HttpError(409, "Only failed renders can be retried.");
  }
  const body = task.requestBody;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new HttpError(409, "This render is too old to retry automatically. Start it again from the studio.");
  }
  const durationSec = typeof (body as any).duration === "number" ? (body as any).duration : 5;
  return startRender(
    {
      path: task.model,
      body: body as Record<string, unknown>,
      credits: task.creditCost ?? creditCostForResolution(task.resolution, task.model, durationSec),
      providerUsd: providerUsdForRender(task.resolution, task.model, durationSec),
      resolution: task.resolution,
      prompt: task.prompt,
      sourceVideoUrl: task.sourceVideoUrl,
      referenceImageUrls: task.referenceImageUrls,
    },
    context
  );
};

/** Live balance for the studio header. Cheap; polled while renders run. */
export const getCreditBalance = async (
  _args: void,
  context: { user?: { id: string } | null; entities: { User: any; VideoTask: any } }
): Promise<{ credits: number; isAdmin: boolean; rendering: number }> => {
  if (!context.user?.id) return { credits: 0, isAdmin: false, rendering: 0 };
  const [user, rendering] = await Promise.all([
    context.entities.User.findUnique({
      where: { id: context.user.id },
      select: { credits: true, isAdmin: true },
    }),
    context.entities.VideoTask.count({
      where: { userId: context.user.id, status: "PROCESSING" },
    }),
  ]);
  return {
    credits: user?.credits ?? 0,
    isAdmin: Boolean(user?.isAdmin),
    rendering,
  };
};

// ============================================================================
// LEGACY OPERATIONS (Retained for backwards compatibility until removed)
// ============================================================================

export const createGenjutsuTask = async (
  {
    sourceVideoUrl,
    referenceImageUrls,
    prompt,
    resolution = "720p",
  }: {
    provider?: "HIGGSFIELD" | "MUAPI";
    sourceVideoUrl: string;
    referenceImageUrls: string[];
    prompt?: string;
    resolution?: string;
    model?: string;
    creditCost?: number;
    sceneControlMode?: "video" | "image";
  },
  context: any
): Promise<VideoTask> => {
  const queued = await hfSubmitGeneration(
    {
      model: "genjutsu",
      prompt: { text: prompt ?? "" },
      media: {
        source: [
          {
            id: sourceVideoUrl,
            url: sourceVideoUrl,
            role: "source",
            kind: "video",
          },
        ],
        reference: referenceImageUrls.map((url) => ({
          id: url,
          url,
          role: "reference" as const,
          kind: "image" as const,
        })),
      },
      settings: { resolution },
    },
    context
  );

  const task = await context.entities.VideoTask.findUnique({
    where: { requestId: queued.requestId },
  });
  if (task) return task;

  return {
    id: queued.requestId,
    userId: context.user?.id ?? "",
    provider: "HIGGSFIELD",
    model: "higgsfield/genjutsu/motion-transfer/v1.0",
    requestId: queued.requestId,
    prompt: prompt ?? null,
    creditCost: null,
    creditsCharged: null,
    attempts: 1,
    providerRequestId: null,
    requestBody: null,
    sourceVideoUrl,
    referenceImageUrls,
    outputVideoUrl: null,
    resolution,
    status: "PROCESSING",
    error: null,
    isPublic: false,
    featuredOnHome: false,
    publicTitle: null,
    publicCategory: null,
    storageKey: null,
    posterUrl: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
};

export const getVideoTaskStatus = async (
  { taskId }: { taskId: string },
  context: any
): Promise<VideoTask> => {
  const task = await context.entities.VideoTask.findUnique({
    where: { id: taskId },
  });
  if (!task) {
    throw new HttpError(404, "Task entity missing");
  }
  if (context.user && task.userId !== context.user.id) {
    throw new HttpError(403, "Forbidden");
  }
  if (task.status === "COMPLETED" || task.status === "FAILED") {
    return task;
  }
  const timeSinceLastUpdateMs =
    Date.now() - new Date(task.updatedAt).getTime();
  if (timeSinceLastUpdateMs < 10000) {
    return task;
  }
  return await syncVideoTaskStatus(
    task,
    context.entities,
    serverResubmitter(),
    walletHooks(context.entities)
  );
};

export const getUserVideoTasks = async (
  _args: void,
  context: any
): Promise<VideoTask[]> => {
  if (!context.user?.id) return [];
  return context.entities.VideoTask.findMany({
    where: { userId: context.user.id },
    orderBy: { createdAt: "desc" },
  });
};

export interface SubmitLongVideoInput {
  sourceVideoUrl: string;
  referenceImageUrls: string[];
  prompt?: string;
  resolution?: "480p" | "720p" | "1080p";
  variant?: "light" | "pro";
  trimStartSec?: number;
  totalDurationSec: number;
  /** Render and charge only piece 1 first, then wait for approval of the rest. */
  previewFirst?: boolean;
}

export interface LongVideoJobSummary {
  id: string;
  status: string;
  variant: string;
  resolution: string;
  prompt: string | null;
  sourceVideoUrl: string;
  totalDurationSec: number;
  segmentCount: number;
  completedCount: number;
  creditCost: number;
  outputVideoUrl: string | null;
  error: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type LongVideoJobWithPieces = LongVideoJob & {
  pieces?: LongVideoPieceState[];
};

/** Adds the ordered per-piece progress the studio shows on running long-video cards. */
async function withPieces(
  job: LongVideoJob,
  entities: { LongVideoSegment: { findMany: (args: any) => Promise<any[]> } }
): Promise<LongVideoJobWithPieces> {
  try {
    const segments = await entities.LongVideoSegment.findMany({
      where: { jobId: job.id },
      orderBy: { index: "asc" },
    });
    return { ...job, pieces: summarizeLongVideoPieces(segments) };
  } catch {
    return job;
  }
}

async function resolveFreshJobUrl(job: LongVideoJob): Promise<LongVideoJob> {
  if (job.status === "COMPLETED" && job.outputStorageKey) {
    try {
      const signed = await getDownloadFileSignedURLFromS3({
        s3Key: job.outputStorageKey,
      });
      return { ...job, outputVideoUrl: signed };
    } catch {
      return job;
    }
  }
  return job;
}

export const submitLongVideoGenjutsu = async (
  args: SubmitLongVideoInput,
  context: any
): Promise<LongVideoJobSummary> => {
  const activeUserId = context.user?.id;
  if (!activeUserId) {
    throw new HttpError(
      401,
      "Please sign in or create an account to generate videos."
    );
  }

  let credentials: { apiKey: string; baseUrl: string };
  try {
    credentials = readServerCredentials(activeUserId);
  } catch (err: unknown) {
    throw new HttpError(
      401,
      err instanceof Error ? err.message : "Connect your Higgsfield API key"
    );
  }

  try {
    await validateExternalMediaUrl(args.sourceVideoUrl);
  } catch (err: unknown) {
    throw new HttpError(
      400,
      err instanceof Error ? err.message : "Invalid source video URL."
    );
  }

  if (!Array.isArray(args.referenceImageUrls) || args.referenceImageUrls.length < 1) {
    throw new HttpError(400, "Add at least one reference image for Genjutsu.");
  }

  const totalDurationSec = Number(args.totalDurationSec);
  // This pipeline handles both multi-clip videos (longer than the model's clip limit)
  // and single trimmed clips, since it cuts the chosen range on the server.
  if (!Number.isFinite(totalDurationSec) || totalDurationSec < MIN_CLIP_DURATION_SEC) {
    throw new HttpError(
      400,
      `Select at least ${MIN_CLIP_DURATION_SEC} seconds of video.`
    );
  }

  const trimStartSec = Math.max(0, Number(args.trimStartSec || 0));
  const resolution =
    args.resolution === "1080p" || args.resolution === "720p"
      ? args.resolution
      : "480p";
  const variant = args.variant === "pro" ? "pro" : "light";

  const plan = estimateLongVideoPlan({
    totalDurationSec,
    trimStartSec,
    resolution,
    variant,
  });

  // Preview-first only makes sense with more than one piece. It charges piece 1 now
  // and the rest when the user approves (see approveLongVideoPreview).
  const previewFirst = Boolean(args.previewFirst) && plan.segmentCount > 1;
  const upfrontCredits = previewFirst
    ? segmentCredits(plan.segments[0]!.durationSec, resolution, variant)
    : plan.credits;

  const dbUser = await context.entities.User.findUnique({
    where: { id: activeUserId },
    select: { isAdmin: true },
  });
  if (!dbUser?.isAdmin && (await providerWalletPaused(context.entities))) {
    throw new HttpError(503, PROVIDER_WALLET_PAUSED_MESSAGE);
  }

  const jobId = randomUUID();
  const reserve = await reserveRenderCredits(context.entities.User, activeUserId, upfrontCredits, {
    refType: "long_video_job",
    refId: jobId,
    providerCostCents: Math.round(
      (previewFirst
        ? creditsToProviderCents(upfrontCredits) / 100
        : plan.totalUsd) * 100
    ),
    note: `genjutsu-${variant} ${resolution} ${plan.totalDurationSec}s`,
  });
  if (!reserve.ok) {
    throw new HttpError(
      402,
      `Insufficient credits (${reserve.balance} available, ${upfrontCredits} needed for ${previewFirst ? "the preview clip" : `${plan.segmentCount} clip${plan.segmentCount === 1 ? "" : "s"}`}). Please upgrade or buy credits to process this video.`
    );
  }

  const chargedCredits = reserve.charged;

  let createdJob: LongVideoJob;
  try {
    createdJob = await context.entities.LongVideoJob.create({
      data: {
        id: jobId,
        userId: activeUserId,
        status: "SPLITTING",
        variant,
        resolution,
        prompt: args.prompt?.trim() || null,
        sourceVideoUrl: args.sourceVideoUrl,
        referenceImageUrls: args.referenceImageUrls,
        trimStartSec,
        totalDurationSec: plan.totalDurationSec,
        segmentCount: plan.segmentCount,
        completedCount: 0,
        creditCost: chargedCredits,
        previewFirst,
        frameCarryover: frameCarryoverEnabled() && plan.segmentCount > 1,
        segments: {
          create: plan.segments.map((seg) => ({
            index: seg.index,
            startSec: seg.startSec,
            durationSec: seg.durationSec,
            status: "PENDING",
          })),
        },
      },
    });
  } catch (err: unknown) {
    await refundCredits(context.entities.User, activeUserId, chargedCredits, {
      refType: "long_video_job",
      refId: jobId,
      note: "Could not create the job",
    });
    throw new HttpError(
      500,
      err instanceof Error ? err.message : "Failed to initialize long video job."
    );
  }

  const platformClient = createPlatformClient(credentials);
  const mediaOps = defaultLongVideoMediaOps(uploadLocalFileToS3);
  void processLongVideoJobSplit({
    jobId: createdJob.id,
    entities: context.entities,
    platformClient,
    mediaOps,
  }).catch(async (err: unknown) => {
    await failAndRefundLongVideoJob({
      jobId: createdJob.id,
      userId: activeUserId,
      creditCost: chargedCredits,
      errorMessage:
        err instanceof Error ? err.message : "Unexpected backend split failure.",
      entities: context.entities,
    }).catch(() => {});
  });

  return createdJob;
};

export interface SubmitSeedanceVideoInput {
  prompt: string;
  totalDurationSec: number;
  resolution?: "480p" | "720p" | "1080p";
  aspectRatio?: string;
}

/**
 * Seedance 2.5 through MuAPI, paid from the server's MUAPI_API_KEY. One piece for up
 * to 30 seconds; longer videos chain extends and are joined into one file.
 */
export const submitSeedanceVideo = async (
  args: SubmitSeedanceVideoInput,
  context: any
): Promise<LongVideoJobSummary> => {
  const activeUserId = context.user?.id;
  if (!activeUserId) {
    throw new HttpError(401, "Please sign in or create an account to generate videos.");
  }

  const prompt = String(args.prompt ?? "").trim();
  if (!prompt) {
    throw new HttpError(400, "Describe the video you want Seedance to make.");
  }
  const requested = Number(args.totalDurationSec);
  if (
    !Number.isFinite(requested) ||
    requested < SEEDANCE_MIN_DURATION_SEC ||
    requested > SEEDANCE_MAX_TOTAL_SEC
  ) {
    throw new HttpError(
      400,
      `Seedance videos can be ${SEEDANCE_MIN_DURATION_SEC} to ${SEEDANCE_MAX_TOTAL_SEC} seconds long.`
    );
  }

  let muapi;
  try {
    muapi = createMuapiClient(readMuapiApiKey(), fetch, warnOnLowMuapiBalance);
  } catch (err: unknown) {
    throw new HttpError(503, err instanceof Error ? err.message : "Seedance is not set up.");
  }

  const plan = estimateSeedancePlan({
    totalDurationSec: clampSeedanceDuration(requested),
    resolution: args.resolution,
  });
  const aspectRatio = normalizeSeedanceAspectRatio(args.aspectRatio);

  // Guard the owner's MuAPI balance: refuse a job MuAPI could not pay for.
  const balance = await muapi.balanceUsd();
  if (balance !== null && balance < plan.usd) {
    console.warn(
      `[seedance] Refused a $${plan.usd.toFixed(2)} job: MuAPI balance is $${balance.toFixed(2)}.`
    );
    throw new HttpError(503, "Seedance is temporarily unavailable. Please try again later.");
  }

  const jobId = randomUUID();
  const reserve = await reserveRenderCredits(context.entities.User, activeUserId, plan.credits, {
    refType: "long_video_job",
    refId: jobId,
    providerCostCents: Math.round(plan.usd * 100),
    note: `seedance ${plan.resolution} ${plan.totalDurationSec}s`,
  });
  if (!reserve.ok) {
    throw new HttpError(
      402,
      `Insufficient credits (${reserve.balance} available, ${plan.credits} needed). Please upgrade or buy credits.`
    );
  }
  const chargedCredits = reserve.charged;

  let createdJob: LongVideoJob;
  try {
    createdJob = await context.entities.LongVideoJob.create({
      data: {
        id: jobId,
        userId: activeUserId,
        status: "PROCESSING_CLIPS",
        variant: SEEDANCE_VARIANT,
        resolution: plan.resolution,
        aspectRatio,
        prompt,
        sourceVideoUrl: "",
        referenceImageUrls: [],
        trimStartSec: 0,
        totalDurationSec: plan.totalDurationSec,
        segmentCount: plan.pieces.length,
        completedCount: 0,
        creditCost: chargedCredits,
        segments: {
          create: plan.pieces.map((piece) => ({
            index: piece.index,
            startSec: piece.startSec,
            durationSec: piece.durationSec,
            status: "PENDING",
          })),
        },
      },
    });
  } catch (err: unknown) {
    await refundCredits(context.entities.User, activeUserId, chargedCredits, {
      refType: "long_video_job",
      refId: jobId,
      note: "Could not create the job",
    });
    throw new HttpError(
      500,
      err instanceof Error ? err.message : "Failed to start the Seedance video."
    );
  }

  try {
    await startSeedanceJob({ job: createdJob, entities: context.entities, muapi });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Seedance did not accept the request.";
    await failAndRefundLongVideoJob({
      jobId: createdJob.id,
      userId: activeUserId,
      creditCost: chargedCredits,
      errorMessage: message,
      entities: context.entities,
    });
    throw new HttpError(502, message);
  }

  return createdJob;
};

export const getLongVideoJobStatus = async (
  { jobId }: { jobId: string },
  context: any
): Promise<LongVideoJobWithPieces> => {
  if (!context.user?.id) {
    throw new HttpError(401, "Authentication required");
  }
  const job = await context.entities.LongVideoJob.findUnique({
    where: { id: jobId },
  });
  if (!job) {
    throw new HttpError(404, "Long video job not found.");
  }
  if (job.userId !== context.user.id && !context.user.isAdmin) {
    throw new HttpError(403, "Forbidden");
  }

  if (job.status === "COMPLETED") {
    return withPieces(await resolveFreshJobUrl(job), context.entities);
  }
  if (job.status === "FAILED" || job.status === "SPLITTING" || job.status === "STITCHING") {
    return withPieces(job, context.entities);
  }

  const timeSinceUpdateMs = Date.now() - new Date(job.updatedAt).getTime();
  if (timeSinceUpdateMs < 5000) {
    return withPieces(job, context.entities);
  }

  if (job.variant === SEEDANCE_VARIANT) {
    try {
      const updated = await syncSeedanceJob({
        job,
        entities: context.entities,
        muapi: createMuapiClient(readMuapiApiKey(), fetch, warnOnLowMuapiBalance),
        mediaOps: defaultLongVideoMediaOps(uploadLocalFileToS3),
      });
      return withPieces(await resolveFreshJobUrl(updated || job), context.entities);
    } catch {
      return withPieces(job, context.entities);
    }
  }

  try {
    const credentials = readServerCredentials(context.user.id);
    const updated = await syncLongVideoJob({
      job,
      entities: context.entities,
      platformClient: createPlatformClient(credentials),
      mediaOps: defaultLongVideoMediaOps(uploadLocalFileToS3),
    });
    return withPieces(await resolveFreshJobUrl(updated || job), context.entities);
  } catch {
    return withPieces(job, context.entities);
  }
};

export const getUserLongVideoJobs = async (
  _args: void,
  context: any
): Promise<LongVideoJobWithPieces[]> => {
  if (!context.user?.id) return [];
  const jobs = await context.entities.LongVideoJob.findMany({
    where: { userId: context.user.id },
    orderBy: { createdAt: "desc" },
    take: 30,
  });
  return Promise.all(
    jobs.map(async (job: LongVideoJob) => {
      const fresh = await resolveFreshJobUrl(job);
      // Only running jobs need per-piece progress on their cards.
      return job.status === "COMPLETED" || job.status === "FAILED"
        ? fresh
        : withPieces(fresh, context.entities);
    })
  );
};

export const cancelLongVideoJob = async (
  { jobId }: { jobId: string },
  context: any
): Promise<LongVideoJob> => {
  if (!context.user?.id) {
    throw new HttpError(401, "Authentication required");
  }
  const job = await context.entities.LongVideoJob.findUnique({
    where: { id: jobId },
  });
  if (!job) {
    throw new HttpError(404, "Long video job not found.");
  }
  if (job.userId !== context.user.id && !context.user.isAdmin) {
    throw new HttpError(403, "Forbidden");
  }
  if (job.status === "COMPLETED" || job.status === "FAILED") {
    return job;
  }
  // Canceling at the preview step keeps the rendered (and paid-for) first piece.
  if (job.status === "AWAITING_APPROVAL") {
    return keepLongVideoPreviewOnly({
      job,
      entities: context.entities,
      mediaOps: defaultLongVideoMediaOps(uploadLocalFileToS3),
    });
  }

  const segments = await context.entities.LongVideoSegment.findMany({
    where: { jobId: job.id },
    orderBy: { index: "asc" },
  });
  const activeIds = segments
    .filter((s: any) => s.status === "PROCESSING" && s.requestId)
    .map((s: any) => s.requestId);

  // MuAPI has no cancel endpoint we rely on; a canceled Seedance piece just finishes unused.
  let platformClient;
  if (job.variant !== SEEDANCE_VARIANT) {
    try {
      platformClient = createPlatformClient(readServerCredentials(context.user.id));
    } catch {
      platformClient = undefined;
    }
  }

  await failAndRefundLongVideoJob({
    jobId: job.id,
    userId: job.userId,
    creditCost: job.creditCost,
    errorMessage: "Canceled",
    entities: context.entities,
    activeRequestIds: activeIds,
    platformClient,
  });

  return context.entities.LongVideoJob.findUnique({ where: { id: job.id } });
};

async function loadOwnedLongVideoJob(jobId: string, context: any) {
  if (!context.user?.id) {
    throw new HttpError(401, "Authentication required");
  }
  const job = await context.entities.LongVideoJob.findUnique({
    where: { id: jobId },
  });
  if (!job) {
    throw new HttpError(404, "Long video job not found.");
  }
  if (job.userId !== context.user.id && !context.user.isAdmin) {
    throw new HttpError(403, "Forbidden");
  }
  return job;
}

/** Credits still owed to render every piece after the preview. */
async function remainingPreviewCredits(job: any, context: any): Promise<number> {
  const segments = await context.entities.LongVideoSegment.findMany({
    where: { jobId: job.id },
    orderBy: { index: "asc" },
  });
  return segments
    .filter((s: any) => s.status === "PENDING")
    .reduce(
      (sum: number, s: any) =>
        sum + segmentCredits(s.durationSec, job.resolution, job.variant),
      0
    );
}

/**
 * "Try again" on a failed long video or Seedance video: starts a new job with
 * the same inputs. The failed job was already refunded, so this is charged
 * like any new video.
 */
export const retryLongVideoJob = async (
  { jobId }: { jobId: string },
  context: any
): Promise<LongVideoJobSummary> => {
  const job = await loadOwnedLongVideoJob(jobId, context);
  if (job.status !== "FAILED") {
    throw new HttpError(409, "Only failed videos can be retried.");
  }
  if (job.variant === SEEDANCE_VARIANT) {
    return submitSeedanceVideo(
      {
        prompt: job.prompt ?? "",
        totalDurationSec: job.totalDurationSec,
        resolution: job.resolution as "480p" | "720p" | "1080p",
        aspectRatio: job.aspectRatio ?? undefined,
      },
      context
    );
  }
  return submitLongVideoGenjutsu(
    {
      sourceVideoUrl: job.sourceVideoUrl,
      referenceImageUrls: job.referenceImageUrls,
      prompt: job.prompt ?? undefined,
      resolution: job.resolution as "480p" | "720p" | "1080p",
      variant: job.variant === "pro" ? "pro" : "light",
      trimStartSec: job.trimStartSec,
      totalDurationSec: job.totalDurationSec,
      previewFirst: job.previewFirst,
    },
    context
  );
};

/**
 * Approves a preview-first long video: charges the remaining pieces and renders them.
 */
export const approveLongVideoPreview = async (
  { jobId }: { jobId: string },
  context: any
): Promise<LongVideoJob> => {
  const job = await loadOwnedLongVideoJob(jobId, context);
  if (job.status !== "AWAITING_APPROVAL") {
    throw new HttpError(409, "This preview is no longer waiting for approval.");
  }

  let credentials: { apiKey: string; baseUrl: string };
  try {
    credentials = readServerCredentials(context.user.id);
  } catch (err: unknown) {
    throw new HttpError(
      401,
      err instanceof Error ? err.message : "Connect your Higgsfield API key"
    );
  }

  const remaining = await remainingPreviewCredits(job, context);
  const reserve = await reserveRenderCredits(context.entities.User, context.user.id, remaining, {
    refType: "long_video_job",
    refId: job.id,
    providerCostCents: creditsToProviderCents(remaining),
    note: "Approved the rest of a preview-first video",
  });
  if (!reserve.ok) {
    throw new HttpError(
      402,
      `Insufficient credits (${reserve.balance} available, ${remaining} needed for the rest of this video). Top up to continue, or keep the preview.`
    );
  }
  const charged = reserve.charged;

  try {
    // Record the charge first so a later failure refunds preview + remainder together.
    await context.entities.LongVideoJob.update({
      where: { id: job.id },
      data: { creditCost: { increment: charged } },
    });
    await submitRemainingLongVideoSegments({
      job,
      entities: context.entities,
      platformClient: createPlatformClient(credentials),
    });
  } catch (err: unknown) {
    // Put the job back so the user can retry or keep the preview, and refund the remainder.
    await context.entities.LongVideoJob.update({
      where: { id: job.id },
      data: {
        status: "AWAITING_APPROVAL",
        approvedAt: null,
        creditCost: { decrement: charged },
      },
    });
    await refundCredits(context.entities.User, context.user.id, charged, {
      refType: "long_video_job",
      refId: job.id,
      note: "Could not start the rest of the video",
    });
    throw new HttpError(
      502,
      err instanceof Error ? err.message : "Could not start the rest of the video."
    );
  }

  return context.entities.LongVideoJob.findUnique({ where: { id: job.id } });
};

/**
 * Ends a preview-first long video at the preview: piece 1 becomes the final video.
 */
export const keepLongVideoPreview = async (
  { jobId }: { jobId: string },
  context: any
): Promise<LongVideoJob> => {
  const job = await loadOwnedLongVideoJob(jobId, context);
  try {
    return await keepLongVideoPreviewOnly({
      job,
      entities: context.entities,
      mediaOps: defaultLongVideoMediaOps(uploadLocalFileToS3),
    });
  } catch (err: unknown) {
    throw new HttpError(
      409,
      err instanceof Error ? err.message : "Could not keep the preview."
    );
  }
};

export const getPublicHomepageShowcase = async (
  _args: void,
  context: any
): Promise<PublicHomepageShowcasePayload> => {
  return resolvePublicHomepageShowcase({
    entities: context.entities,
    curatedStorageKeys: getCuratedHomepageStorageKeys(),
    resolveStorageKey: (s3Key) => getDownloadFileSignedURLFromS3({ s3Key }),
  });
};

export const toggleVideoPublicVisibility = async (
  args: ToggleVideoPublicInput,
  context: any
): Promise<VideoTask> => {
  return setVideoTaskPublicVisibility({
    args,
    user: context.user,
    entities: context.entities,
    createHttpError: (status, message) => new HttpError(status, message),
  });
};

export const toggleFilePublicVisibility = async (
  args: ToggleFilePublicInput,
  context: any
): Promise<File> => {
  return setFilePublicVisibility({
    args,
    user: context.user,
    entities: context.entities,
    createHttpError: (status, message) => new HttpError(status, message),
  });
};
