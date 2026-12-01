/**
 * The FAYAA MCP tools. Each call runs as the signed-in FAYAA user and goes
 * through the same operations the studio uses, so credits are reserved,
 * charged and refunded exactly as they are on the web.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { config, HttpError, prisma } from "wasp/server";
import * as z from "zod";

import { estimateLongVideoPlan, MIN_CLIP_DURATION_SEC } from "../video-studio/longVideoPlanning";
import {
  cancelLongVideoJob,
  getLongVideoJobStatus,
  getVideoTaskStatus,
  submitLongVideoGenjutsu,
  submitSeedanceVideo,
} from "../video-studio/operations";
import {
  estimateSeedancePlan,
  SEEDANCE_ASPECT_RATIOS,
  SEEDANCE_MAX_TOTAL_SEC,
  SEEDANCE_MIN_DURATION_SEC,
  SEEDANCE_VARIANT,
} from "../video-studio/seedancePlanning";
import type { McpAuthUser } from "./oauthStore";

export const MCP_SERVER_INFO = { name: "fayaa", title: "FAYAA", version: "1.0.0" } as const;

export const MCP_INSTRUCTIONS = [
  "FAYAA makes AI videos on the user's FAYAA account and spends their FAYAA credits.",
  "Models: Seedance 2.5 (text to video, 4 to 120 seconds) and Higgsfield Genjutsu (motion transfer: a source video plus 1 to 4 reference images of the new subject).",
  "Before generating, call fayaa_estimate_cost and tell the user the credit cost unless they already agreed to it.",
  "Generation is asynchronous: fayaa_generate_video returns a video_id right away. Poll fayaa_get_video_status about every 30 to 60 seconds; most videos finish in 1 to 10 minutes.",
  "Failed or canceled videos refund their credits automatically.",
].join(" ");

const RESOLUTIONS = ["480p", "720p", "1080p"] as const;

type OpContext = {
  user: { id: string; isAdmin: boolean; email: string | null };
  entities: {
    User: typeof prisma.user;
    VideoTask: typeof prisma.videoTask;
    LongVideoJob: typeof prisma.longVideoJob;
    LongVideoSegment: typeof prisma.longVideoSegment;
    Logs: typeof prisma.logs;
  };
};

function opContext(user: McpAuthUser): OpContext {
  return {
    user: { id: user.userId, isAdmin: user.isAdmin, email: user.email },
    entities: {
      User: prisma.user,
      VideoTask: prisma.videoTask,
      LongVideoJob: prisma.longVideoJob,
      LongVideoSegment: prisma.longVideoSegment,
      Logs: prisma.logs,
    },
  };
}

function studioUrl(): string {
  return `${config.frontendUrl}/studio`;
}
function pricingUrl(): string {
  return `${config.frontendUrl}/pricing`;
}

function ok(summary: string, data: Record<string, unknown>): CallToolResult {
  return {
    content: [{ type: "text", text: `${summary}\n\n${JSON.stringify(data, null, 2)}` }],
    structuredContent: data,
  };
}

function fail(message: string): CallToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

/** Turns an operation error into a tool error the model can explain to the user. */
function toolError(err: unknown): CallToolResult {
  if (err instanceof HttpError) {
    if (err.statusCode === 402) {
      return fail(`${err.message} Buy credits or upgrade at ${pricingUrl()}`);
    }
    return fail(err.message || `Request failed (${err.statusCode}).`);
  }
  console.error("[mcp] tool error", err);
  return fail(err instanceof Error ? err.message : "Something went wrong on FAYAA.");
}

async function run(fn: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await fn();
  } catch (err) {
    return toolError(err);
  }
}

function friendlyStatus(status: string): string {
  switch (status) {
    case "SPLITTING":
    case "PENDING":
      return "queued";
    case "PROCESSING":
    case "PROCESSING_CLIPS":
    case "STITCHING":
      return "processing";
    case "AWAITING_APPROVAL":
      return "awaiting_approval";
    case "COMPLETED":
      return "completed";
    case "FAILED":
      return "failed";
    default:
      return status.toLowerCase();
  }
}

function modelName(variant: string): string {
  if (variant === SEEDANCE_VARIANT) return "seedance";
  return variant === "pro" ? "genjutsu-pro" : "genjutsu-light";
}

function describeJob(job: any) {
  const status = friendlyStatus(job.status);
  return {
    video_id: job.id,
    kind: "video",
    model: modelName(job.variant),
    status,
    progress:
      job.segmentCount > 1
        ? `${job.completedCount}/${job.segmentCount} pieces done`
        : status === "completed"
          ? "done"
          : status,
    prompt: job.prompt ?? null,
    duration_sec: job.totalDurationSec,
    resolution: job.resolution,
    aspect_ratio: job.aspectRatio ?? null,
    credits_charged: job.creditCost,
    video_url: status === "completed" ? job.outputVideoUrl : null,
    error: job.error ?? null,
    created_at: new Date(job.createdAt).toISOString(),
    studio_url: studioUrl(),
  };
}

function describeTask(task: any) {
  const status = friendlyStatus(task.status);
  return {
    video_id: task.id,
    kind: "clip",
    model: task.model,
    status,
    prompt: task.prompt ?? null,
    resolution: task.resolution,
    credits_charged: task.creditsCharged ?? task.creditCost ?? null,
    video_url: status === "completed" ? task.outputVideoUrl : null,
    error: task.error ?? null,
    created_at: new Date(task.createdAt).toISOString(),
    studio_url: studioUrl(),
  };
}

function estimate(args: {
  model: "seedance" | "genjutsu";
  duration_sec: number;
  resolution?: (typeof RESOLUTIONS)[number];
  variant?: "light" | "pro";
}) {
  if (args.model === "seedance") {
    const plan = estimateSeedancePlan({
      totalDurationSec: args.duration_sec,
      resolution: args.resolution ?? "720p",
    });
    return {
      model: "seedance",
      duration_sec: plan.totalDurationSec,
      resolution: plan.resolution,
      pieces: plan.pieces.length,
      credits: plan.credits,
    };
  }
  const resolution = args.resolution ?? "480p";
  const variant = args.variant ?? "light";
  const plan = estimateLongVideoPlan({
    totalDurationSec: Math.max(MIN_CLIP_DURATION_SEC, args.duration_sec),
    resolution,
    variant,
  });
  return {
    model: `genjutsu-${variant}`,
    duration_sec: plan.totalDurationSec,
    resolution,
    pieces: plan.segments.length,
    credits: plan.credits,
  };
}

export function registerFayaaTools(server: McpServer, user: McpAuthUser): void {
  const readOnly = { readOnlyHint: true, openWorldHint: false } as const;

  server.registerTool(
    "fayaa_get_account",
    {
      title: "Get FAYAA account",
      description:
        "Show the connected FAYAA account: email, credit balance and plan. Use it to check the user can afford a video.",
      inputSchema: {},
      annotations: readOnly,
    },
    async () =>
      run(async () => {
        const u = await prisma.user.findUnique({
          where: { id: user.userId },
          select: { email: true, credits: true, subscriptionPlan: true, subscriptionStatus: true },
        });
        if (!u) return fail("This FAYAA account no longer exists.");
        return ok(`${u.email ?? "Your account"} has ${u.credits} credits.`, {
          email: u.email,
          credits: u.credits,
          plan: u.subscriptionPlan ?? "free",
          subscription_status: u.subscriptionStatus ?? null,
          buy_credits_url: pricingUrl(),
          studio_url: studioUrl(),
        });
      })
  );

  server.registerTool(
    "fayaa_list_models",
    {
      title: "List FAYAA video models",
      description: "List the video models FAYAA can generate with, their inputs, limits and example credit costs.",
      inputSchema: {},
      annotations: readOnly,
    },
    async () =>
      run(async () => {
        const models = [
          {
            id: "seedance",
            name: "Seedance 2.5",
            type: "text-to-video",
            inputs: "prompt (required)",
            duration_sec: { min: SEEDANCE_MIN_DURATION_SEC, max: SEEDANCE_MAX_TOTAL_SEC, default: 10 },
            resolutions: RESOLUTIONS,
            default_resolution: "720p",
            aspect_ratios: SEEDANCE_ASPECT_RATIOS,
            notes: "Over 30 seconds is made in pieces that continue each other and are joined into one video.",
            example_cost: estimate({ model: "seedance", duration_sec: 10, resolution: "720p" }),
          },
          {
            id: "genjutsu",
            name: "Higgsfield Genjutsu (motion transfer)",
            type: "video-to-video",
            inputs:
              "source_video_url (the motion to copy) and 1 to 4 reference_image_urls (the new subject); prompt optional",
            variants: {
              light: "fast, clips up to 15 seconds per piece",
              pro: "higher fidelity, clips up to 30 seconds per piece",
            },
            duration_sec: { min: MIN_CLIP_DURATION_SEC, note: "how much of the source video to use, from trim_start_sec" },
            resolutions: RESOLUTIONS,
            default_resolution: "480p",
            example_cost: estimate({ model: "genjutsu", duration_sec: 10, resolution: "480p", variant: "light" }),
          },
        ];
        return ok("FAYAA has 2 video models.", { models });
      })
  );

  server.registerTool(
    "fayaa_estimate_cost",
    {
      title: "Estimate video cost",
      description:
        "Work out how many FAYAA credits a video will cost and whether the account has enough. Nothing is charged.",
      inputSchema: {
        model: z.enum(["seedance", "genjutsu"]),
        duration_sec: z.number().min(1).max(600).describe("Length of the video in seconds"),
        resolution: z.enum(RESOLUTIONS).optional(),
        variant: z.enum(["light", "pro"]).optional().describe("Genjutsu only"),
      },
      annotations: readOnly,
    },
    async (args) =>
      run(async () => {
        const est = estimate(args);
        const u = await prisma.user.findUnique({
          where: { id: user.userId },
          select: { credits: true },
        });
        const balance = u?.credits ?? 0;
        const enough = user.isAdmin || balance >= est.credits;
        return ok(
          `${est.credits} credits for ${est.duration_sec}s of ${est.model} at ${est.resolution}. Balance: ${balance}.`,
          { ...est, balance, enough_credits: enough, ...(enough ? {} : { buy_credits_url: pricingUrl() }) }
        );
      })
  );

  server.registerTool(
    "fayaa_generate_video",
    {
      title: "Generate a video",
      description: [
        "Start a video on FAYAA and charge the user's credits. Returns a video_id at once; poll fayaa_get_video_status until it is completed.",
        "model 'seedance': text to video from a prompt (4 to 120 seconds, aspect_ratio optional).",
        "model 'genjutsu': motion transfer; needs source_video_url (public https video) and 1 to 4 reference_image_urls (public https images), and duration_sec no longer than the source from trim_start_sec.",
        "Credits are refunded automatically if the video fails.",
      ].join(" "),
      inputSchema: {
        model: z.enum(["seedance", "genjutsu"]),
        prompt: z.string().max(4000).optional().describe("Required for seedance; optional style or action hint for genjutsu"),
        duration_sec: z.number().min(1).max(600),
        resolution: z.enum(RESOLUTIONS).optional().describe("Default 720p for seedance, 480p for genjutsu"),
        aspect_ratio: z.enum(SEEDANCE_ASPECT_RATIOS).optional().describe("Seedance only. Default 16:9"),
        source_video_url: z.string().url().optional().describe("Genjutsu only"),
        reference_image_urls: z.array(z.string().url()).max(4).optional().describe("Genjutsu only"),
        variant: z.enum(["light", "pro"]).optional().describe("Genjutsu only. Default light"),
        trim_start_sec: z.number().min(0).optional().describe("Genjutsu only: where in the source video to start"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (args) =>
      run(async () => {
        const ctx = opContext(user);
        if (args.model === "seedance") {
          const prompt = args.prompt?.trim();
          if (!prompt) return fail("Seedance needs a prompt describing the video.");
          const job = await submitSeedanceVideo(
            {
              prompt,
              totalDurationSec: args.duration_sec,
              resolution: args.resolution ?? "720p",
              aspectRatio: args.aspect_ratio,
            },
            ctx
          );
          return ok(
            `Started a ${job.totalDurationSec}s Seedance video for ${job.creditCost} credits. Poll fayaa_get_video_status with this video_id.`,
            describeJob(job)
          );
        }
        if (!args.source_video_url) return fail("Genjutsu needs source_video_url (the video whose motion to copy).");
        const refs = args.reference_image_urls ?? [];
        if (refs.length < 1) return fail("Genjutsu needs 1 to 4 reference_image_urls of the new subject.");
        const job = await submitLongVideoGenjutsu(
          {
            sourceVideoUrl: args.source_video_url,
            referenceImageUrls: refs,
            prompt: args.prompt,
            resolution: args.resolution ?? "480p",
            variant: args.variant ?? "light",
            trimStartSec: args.trim_start_sec ?? 0,
            totalDurationSec: args.duration_sec,
          },
          ctx
        );
        return ok(
          `Started a Genjutsu ${args.variant ?? "light"} video (${job.segmentCount} piece${job.segmentCount === 1 ? "" : "s"}) for ${job.creditCost} credits. Poll fayaa_get_video_status with this video_id.`,
          describeJob(job)
        );
      })
  );

  server.registerTool(
    "fayaa_get_video_status",
    {
      title: "Get video status",
      description:
        "Check a video started with fayaa_generate_video (or in the FAYAA studio). When status is 'completed', video_url is a download link that expires after a while; call again for a fresh one.",
      inputSchema: { video_id: z.string().min(1).max(64) },
      annotations: readOnly,
    },
    async ({ video_id }) =>
      run(async () => {
        const ctx = opContext(user);
        const job = await prisma.longVideoJob.findUnique({ where: { id: video_id }, select: { id: true } });
        if (job) {
          const fresh = await getLongVideoJobStatus({ jobId: video_id }, ctx);
          const d = describeJob(fresh);
          return ok(`Video ${d.video_id} is ${d.status}${d.video_url ? `: ${d.video_url}` : "."}`, d);
        }
        const task = await prisma.videoTask.findUnique({ where: { id: video_id }, select: { userId: true } });
        if (!task || (task.userId !== user.userId && !user.isAdmin)) {
          return fail("No video with that id on this FAYAA account.");
        }
        const fresh = await getVideoTaskStatus({ taskId: video_id }, ctx);
        const d = describeTask(fresh);
        return ok(`Video ${d.video_id} is ${d.status}${d.video_url ? `: ${d.video_url}` : "."}`, d);
      })
  );

  server.registerTool(
    "fayaa_list_videos",
    {
      title: "List recent videos",
      description: "List the account's most recent FAYAA videos, newest first, with their status.",
      inputSchema: { limit: z.number().int().min(1).max(50).optional().describe("Default 10") },
      annotations: readOnly,
    },
    async ({ limit }) =>
      run(async () => {
        const take = limit ?? 10;
        const [jobs, tasks] = await Promise.all([
          prisma.longVideoJob.findMany({
            where: { userId: user.userId },
            orderBy: { createdAt: "desc" },
            take,
          }),
          prisma.videoTask.findMany({
            where: { userId: user.userId },
            orderBy: { createdAt: "desc" },
            take,
          }),
        ]);
        const videos = [...jobs.map(describeJob), ...tasks.map(describeTask)]
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .slice(0, take)
          // Links in a list go stale fast; fayaa_get_video_status gives a fresh one.
          .map((v) => ({ ...v, video_url: undefined }));
        return ok(
          videos.length ? `${videos.length} recent video${videos.length === 1 ? "" : "s"}.` : "No videos yet.",
          { videos }
        );
      })
  );

  server.registerTool(
    "fayaa_cancel_video",
    {
      title: "Cancel a video",
      description: "Cancel a video that is still rendering and refund its credits.",
      inputSchema: { video_id: z.string().min(1).max(64) },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ video_id }) =>
      run(async () => {
        const job = await cancelLongVideoJob({ jobId: video_id }, opContext(user));
        const d = describeJob(job);
        return ok(`Video ${d.video_id} is now ${d.status}.`, d);
      })
  );
}
