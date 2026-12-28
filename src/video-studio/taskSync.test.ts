import { describe, expect, it, vi } from "vitest";
import { PROVIDER_WALLET_USER_MESSAGE } from "../credits/providerWalletText";
import { higgsfieldOutcome, providerRequestIdOf, settleVideoTask } from "./taskSync";

function makeTask(overrides: Record<string, unknown> = {}): any {
  return {
    id: "t1",
    userId: "u1",
    provider: "HIGGSFIELD",
    model: "higgsfield/genjutsu-light/motion-transfer/v1.0",
    requestId: "req-1",
    providerRequestId: null,
    status: "PROCESSING",
    resolution: "720p",
    creditCost: 12,
    creditsCharged: 12,
    attempts: 1,
    requestBody: { prompt: "x", duration: 5 },
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

/** Fake VideoTask delegate that behaves like Prisma for the calls settle makes. */
function makeStore(task: any) {
  const user = { credits: 0 };
  const VideoTask = {
    findUnique: vi.fn(async () => ({ ...task })),
    update: vi.fn(async ({ where, data }: any) => {
      if (where.status && task.status !== where.status) {
        throw Object.assign(new Error("Record not found"), { code: "P2025" });
      }
      const { user: nested, ...rest } = data;
      if (nested?.update?.credits?.increment) user.credits += nested.update.credits.increment;
      Object.assign(task, rest);
      return { ...task };
    }),
    updateMany: vi.fn(async ({ where, data }: any) => {
      if (where.status && task.status !== where.status) return { count: 0 };
      if (where.attempts !== undefined && task.attempts !== where.attempts) return { count: 0 };
      Object.assign(task, data);
      return { count: 1 };
    }),
  };
  return { VideoTask, user };
}

describe("settleVideoTask", () => {
  it("gives a provider failure one free do-over, keeping the client's request id", async () => {
    const task = makeTask();
    const { VideoTask, user } = makeStore(task);
    const resubmit = vi.fn(async () => ({ requestId: "req-2" }));
    const result = await settleVideoTask(
      VideoTask,
      { ...task },
      higgsfieldOutcome({ status: "failed", error: "GPU crashed" }),
      resubmit
    );
    expect(result).toBe("retrying");
    expect(resubmit).toHaveBeenCalledWith(task.model, task.requestBody);
    expect(task).toMatchObject({ status: "PROCESSING", attempts: 2, providerRequestId: "req-2", requestId: "req-1" });
    expect(providerRequestIdOf(task)).toBe("req-2");
    expect(user.credits).toBe(0); // charge kept, nothing refunded yet
  });

  it("refunds once the do-over also fails", async () => {
    const task = makeTask({ attempts: 2, providerRequestId: "req-2" });
    const { VideoTask, user } = makeStore(task);
    const resubmit = vi.fn();
    const result = await settleVideoTask(VideoTask, { ...task }, higgsfieldOutcome({ status: "failed" }), resubmit);
    expect(result).toBe("failed");
    expect(resubmit).not.toHaveBeenCalled();
    expect(task.status).toBe("FAILED");
    expect(user.credits).toBe(12);
  });

  it("never refunds twice when two pollers settle the same failure", async () => {
    const task = makeTask({ requestBody: null });
    const { VideoTask, user } = makeStore(task);
    const snapshot = { ...task };
    const outcome = higgsfieldOutcome({ status: "nsfw" });
    const [a, b] = await Promise.all([
      settleVideoTask(VideoTask, snapshot, outcome),
      settleVideoTask(VideoTask, snapshot, outcome),
    ]);
    expect([a, b].sort()).toEqual(["failed", "noop"]);
    expect(user.credits).toBe(12);
    expect(task.error).toBe("Blocked by the content filter");
  });

  it("does not retry when the platform's provider wallet is empty, refunds with a clear message and alerts", async () => {
    const task = makeTask();
    const { VideoTask, user } = makeStore(task);
    const resubmit = vi.fn();
    const onProviderWalletEmpty = vi.fn(async () => {});
    const result = await settleVideoTask(
      VideoTask,
      { ...task },
      higgsfieldOutcome({
        status: "failed",
        error: "Your credit balance is too low to complete this request. Please top up your balance and try again.",
      }),
      resubmit,
      { onProviderWalletEmpty }
    );
    expect(result).toBe("failed");
    expect(resubmit).not.toHaveBeenCalled();
    expect(task.error).toBe(PROVIDER_WALLET_USER_MESSAGE);
    expect(user.credits).toBe(12);
    expect(onProviderWalletEmpty).toHaveBeenCalledOnce();
  });

  it("does not refund admins who were never charged", async () => {
    const task = makeTask({ creditsCharged: 0, requestBody: null });
    const { VideoTask, user } = makeStore(task);
    await settleVideoTask(VideoTask, { ...task }, higgsfieldOutcome({ status: "failed" }));
    expect(task.status).toBe("FAILED");
    expect(user.credits).toBe(0);
  });

  it("completes a finished render", async () => {
    const task = makeTask();
    const { VideoTask } = makeStore(task);
    const result = await settleVideoTask(
      VideoTask,
      { ...task },
      higgsfieldOutcome({ status: "completed", video: { url: "https://cdn/x.mp4" } })
    );
    expect(result).toBe("completed");
    expect(task).toMatchObject({ status: "COMPLETED", outputVideoUrl: "https://cdn/x.mp4" });
  });
});
