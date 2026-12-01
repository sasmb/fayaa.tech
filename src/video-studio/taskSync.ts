import type { VideoTask } from "wasp/entities";
import { refundToOwner } from "../credits/ledger";
import {
  isProviderWalletMessage,
  PROVIDER_WALLET_USER_MESSAGE,
} from "../credits/providerWalletText";
import { usdToCredits } from "./pricing";
import { MOTION_MODELS } from "./templates";

interface MuApiPollingResponse {
  status: string;
  outputs?: string[];
  output?: { video_url?: string };
  error?: string;
}

interface HiggsfieldPollingResponse {
  status: string;
  video?: { url?: string };
  output_url?: string;
  video_url?: string;
  error?: unknown;
}

export interface TaskSyncEntities {
  VideoTask: {
    findUnique: (args: { where: { id: string } }) => Promise<VideoTask | null>;
    update: (args: any) => Promise<VideoTask>;
    updateMany: (args: any) => Promise<{ count: number }>;
  };
}

/** Resubmits a render to the provider (same model path and body). */
export type ResubmitFn = (
  modelPath: string,
  body: Record<string, unknown>
) => Promise<{ requestId: string }>;

/** A render that fails at the provider gets this many attempts in total. */
export const MAX_RENDER_ATTEMPTS = 2;

const MAX_ATTEMPT_DURATION_MS = 30 * 60 * 1000; // 30 minutes per attempt render timeout safeguard

/** What the provider bills the platform for one render, in USD (no markup). */
export function providerUsdForRender(
  resolution?: string,
  modelOrVariant?: string,
  durationSec?: number
): number {
  const sec = Math.max(4, Math.min(30, Math.ceil(durationSec || 5)));
  const matchedModel = MOTION_MODELS.find(
    (m) =>
      m.id === modelOrVariant ||
      m.name.toLowerCase() === modelOrVariant?.toLowerCase() ||
      (modelOrVariant === "pro" && m.id.includes("genjutsu/motion-transfer")) ||
      (modelOrVariant === "light" && m.id.includes("genjutsu-light"))
  );

  const isPro =
    modelOrVariant === "pro" ||
    modelOrVariant === "higgsfield/genjutsu/motion-transfer/v1.0";
  const fallbackRates = isPro
    ? { "480p": 0.159, "720p": 0.3405, "1080p": 0.816 }
    : { "480p": 0.025, "720p": 0.05, "1080p": 0.1 };

  const rates = matchedModel?.usdPerSecByRes ?? fallbackRates;
  const resKey = (
    resolution === "1080p" || resolution === "480p" ? resolution : "720p"
  ) as "480p" | "720p" | "1080p";
  const usdPerSec = rates[resKey] ?? rates["720p"];
  return Number((sec * usdPerSec).toFixed(2));
}

export function creditCostForResolution(
  resolution?: string,
  modelOrVariant?: string,
  durationSec?: number
): number {
  // Provider cost x markup, at 30 credits per $1 (see pricing.ts).
  return usdToCredits(providerUsdForRender(resolution, modelOrVariant, durationSec));
}

function formatProviderError(error: unknown, fallback: string): string {
  if (typeof error === "string" && error.trim()) return error;
  if (error && typeof error === "object") {
    const detail =
      (error as { detail?: unknown; message?: unknown }).detail ??
      (error as { message?: unknown }).message;
    if (typeof detail === "string" && detail.trim()) return detail;
  }
  return fallback;
}

/** The provider's request id for the task's current attempt. */
export function providerRequestIdOf(task: Pick<VideoTask, "requestId"> & { providerRequestId?: string | null }): string {
  return task.providerRequestId || task.requestId;
}

/** Credits to give back when a task fails: what was charged; older rows fall back to an estimate. */
export function refundAmountFor(task: VideoTask): number {
  return task.creditsCharged ?? creditCostForResolution(task.resolution, task.model);
}

/**
 * Marks a PROCESSING task FAILED and refunds its charge in ONE statement.
 * Returns false if another worker already settled it (so nothing is refunded twice).
 */
export async function failVideoTaskAndRefund(
  VideoTaskDelegate: TaskSyncEntities["VideoTask"],
  task: VideoTask,
  reason: string
): Promise<boolean> {
  const refund = refundAmountFor(task);
  try {
    await VideoTaskDelegate.update({
      where: { id: task.id, status: "PROCESSING" },
      data: {
        status: "FAILED",
        error: reason,
        ...refundToOwner(refund, {
          refType: "video_task",
          refId: task.id,
          note: reason,
        }),
      },
    });
    return true;
  } catch (err) {
    if ((err as { code?: unknown })?.code === "P2025") return false;
    throw err;
  }
}

export async function completeVideoTask(
  VideoTaskDelegate: TaskSyncEntities["VideoTask"],
  task: VideoTask,
  outputVideoUrl: string
): Promise<boolean> {
  const done = await VideoTaskDelegate.updateMany({
    where: { id: task.id, status: "PROCESSING" },
    data: { status: "COMPLETED", outputVideoUrl, error: null },
  });
  return done.count > 0;
}

/** Provider failures worth a free second attempt (not content-filter blocks or user cancels). */
export function isRetryableFailure(providerStatus: string): boolean {
  return providerStatus === "failed" || providerStatus === "error" || providerStatus === "timeout";
}

/**
 * The free do-over: resubmits a failed render once with the same request, keeping
 * the original charge. Returns true if the task is running again.
 */
export async function tryFreeRetry(
  VideoTaskDelegate: TaskSyncEntities["VideoTask"],
  task: VideoTask,
  resubmit: ResubmitFn | undefined,
  lastError: string
): Promise<boolean> {
  const attempts = task.attempts ?? 1;
  const body = task.requestBody;
  if (
    !resubmit ||
    attempts >= MAX_RENDER_ATTEMPTS ||
    !body ||
    typeof body !== "object" ||
    Array.isArray(body)
  ) {
    return false;
  }
  let next: { requestId: string };
  try {
    next = await resubmit(task.model, body as Record<string, unknown>);
  } catch (err) {
    console.warn(`[render-retry] Resubmit failed for task ${task.id}:`, err);
    return false;
  }
  // Optimistic lock on `attempts` so two pollers cannot both start a retry.
  const moved = await VideoTaskDelegate.updateMany({
    where: { id: task.id, status: "PROCESSING", attempts },
    data: {
      attempts: attempts + 1,
      providerRequestId: next.requestId,
      error: `Retrying for free after: ${lastError}`.slice(0, 500),
    },
  });
  if (moved.count === 0) {
    console.warn(`[render-retry] Task ${task.id} was settled by another worker; extra attempt ${next.requestId} is unused.`);
    return false;
  }
  console.info(`[render-retry] Task ${task.id} attempt ${attempts + 1} started as ${next.requestId} after: ${lastError}`);
  return true;
}

export interface SettleHooks {
  /** Called when the provider failed a render because the PLATFORM wallet is empty. */
  onProviderWalletEmpty?: (providerMessage: string) => Promise<void>;
}

export type ProviderOutcome =
  | { kind: "running" }
  | { kind: "completed"; url: string }
  | { kind: "failed"; providerStatus: string; reason: string };

/**
 * Applies one provider status to a task: completes it, retries it once for free,
 * or fails and refunds it. Shared by the studio poll, the MCP status tool and the
 * background job so they can never disagree.
 */
export async function settleVideoTask(
  VideoTaskDelegate: TaskSyncEntities["VideoTask"],
  task: VideoTask,
  outcome: ProviderOutcome,
  resubmit?: ResubmitFn,
  hooks?: SettleHooks
): Promise<"running" | "completed" | "retrying" | "failed" | "noop"> {
  if (task.status !== "PROCESSING") return "noop";
  if (outcome.kind === "running") return "running";
  if (outcome.kind === "completed") {
    return (await completeVideoTask(VideoTaskDelegate, task, outcome.url)) ? "completed" : "noop";
  }
  if (isProviderWalletMessage(outcome.reason)) {
    // Retrying can't help until the owner tops up; refund now with a message that
    // doesn't make the customer think THEIR credits ran out.
    const failed = await failVideoTaskAndRefund(VideoTaskDelegate, task, PROVIDER_WALLET_USER_MESSAGE);
    if (failed) await hooks?.onProviderWalletEmpty?.(outcome.reason).catch(() => {});
    return failed ? "failed" : "noop";
  }
  if (
    isRetryableFailure(outcome.providerStatus) &&
    (await tryFreeRetry(VideoTaskDelegate, task, resubmit, outcome.reason))
  ) {
    return "retrying";
  }
  return (await failVideoTaskAndRefund(VideoTaskDelegate, task, outcome.reason)) ? "failed" : "noop";
}

/** Maps a Higgsfield status payload to an outcome. */
export function higgsfieldOutcome(data: {
  status?: string;
  video?: { url?: string };
  output_url?: string;
  video_url?: string;
  images?: Array<{ url?: string }>;
  error?: unknown;
}): ProviderOutcome {
  const status = String(data.status ?? "");
  const url =
    data.video?.url || data.output_url || data.video_url || data.images?.[0]?.url;
  if (status === "completed" && url) return { kind: "completed", url };
  if (status === "nsfw") {
    return { kind: "failed", providerStatus: status, reason: "Blocked by the content filter" };
  }
  if (status === "canceled") {
    return { kind: "failed", providerStatus: status, reason: "Canceled" };
  }
  if (status === "failed" || status === "error") {
    return {
      kind: "failed",
      providerStatus: "failed",
      reason: formatProviderError(data.error, "Higgsfield could not finish this render"),
    };
  }
  return { kind: "running" };
}

/**
 * Checks external provider status (Higgsfield or MuAPI) for a single VideoTask,
 * updating its database state to COMPLETED or FAILED as appropriate.
 *
 * Safe for concurrent execution from both interactive user queries
 * and recurring background pg-boss workers. Credit refunds on failure are atomic.
 */
export async function syncVideoTaskStatus(
  task: VideoTask,
  entities: TaskSyncEntities,
  resubmit?: ResubmitFn,
  hooks?: SettleHooks
): Promise<VideoTask> {
  if (task.status === "COMPLETED" || task.status === "FAILED") {
    return task;
  }

  const reload = async () =>
    (await entities.VideoTask.findUnique({ where: { id: task.id } })) || task;

  // 1. Stale/timed-out tasks: each attempt gets 30 minutes.
  const attempts = Math.max(1, task.attempts ?? 1);
  const taskAgeMs = Date.now() - new Date(task.createdAt).getTime();
  if (taskAgeMs > MAX_ATTEMPT_DURATION_MS * attempts) {
    await settleVideoTask(
      entities.VideoTask,
      task,
      {
        kind: "failed",
        providerStatus: "timeout",
        reason: "Render timed out after 30 minutes without upstream completion.",
      },
      resubmit,
      hooks
    );
    return reload();
  }

  // 2. Poll the upstream AI provider
  try {
    if (task.provider === "MUAPI") {
      const res = await fetch(
        `https://api.muapi.ai/api/v1/predictions/${providerRequestIdOf(task)}/result`,
        { headers: { "x-api-key": process.env.MUAPI_API_KEY || "" } }
      );
      if (res.ok) {
        const data = (await res.json()) as MuApiPollingResponse;
        const outputUrl = data.outputs?.[0] || data.output?.video_url;
        let outcome: ProviderOutcome = { kind: "running" };
        if (data.status === "completed" && outputUrl) {
          outcome = { kind: "completed", url: outputUrl };
        } else if (data.status === "failed" || data.status === "error" || data.status === "canceled") {
          outcome = {
            kind: "failed",
            providerStatus: data.status === "canceled" ? "canceled" : "failed",
            reason: data.error || "MuAPI rendering pipeline failure",
          };
        }
        if (outcome.kind !== "running") {
          // MuAPI renders are not resubmitted from here (no stored body).
          await settleVideoTask(entities.VideoTask, task, outcome);
          return reload();
        }
      }
    } else {
      const baseUrl = (
        process.env.HF_API_BASE_URL || "https://api.higgsfield.ai"
      ).replace(/\/+$/, "");
      const res = await fetch(
        `${baseUrl}/requests/${encodeURIComponent(providerRequestIdOf(task))}/status`,
        { headers: { Authorization: `Key ${process.env.HF_CREDENTIALS || ""}` } }
      );
      if (res.ok) {
        const outcome = higgsfieldOutcome((await res.json()) as HiggsfieldPollingResponse);
        if (outcome.kind !== "running") {
          await settleVideoTask(entities.VideoTask, task, outcome, resubmit, hooks);
          return reload();
        }
      } else {
        console.warn(
          `[syncVideoTaskStatus] Higgsfield status ${res.status} for task ${task.id} (${providerRequestIdOf(task)}): ${(await res.text().catch(() => "")).slice(0, 300)}`
        );
      }
    }
  } catch (error) {
    console.warn(
      `[syncVideoTaskStatus] Network error checking task ${task.id}:`,
      error
    );
  }

  return task;
}
