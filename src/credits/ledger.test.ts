import { describe, expect, it, vi } from "vitest";
import { refundToOwner, reserveRenderCredits } from "./ledger";

function fakeUsers(rows: Record<string, { credits: number; isAdmin: boolean }>) {
  const ledger: any[] = [];
  const User = {
    findUnique: vi.fn(async ({ where }: any) => {
      const row = rows[where.id];
      return row ? { id: where.id, ...row } : null;
    }),
    // Mirrors Prisma: conditional where throws P2025, nested create is atomic.
    update: vi.fn(async ({ where, data }: any) => {
      const row = rows[where.id];
      if (!row || (where.credits?.gte !== undefined && row.credits < where.credits.gte)) {
        throw Object.assign(new Error("Record not found"), { code: "P2025" });
      }
      if (data.credits?.decrement) row.credits -= data.credits.decrement;
      if (data.credits?.increment) row.credits += data.credits.increment;
      if (data.creditTransactions?.create) ledger.push({ userId: where.id, ...data.creditTransactions.create });
      return { id: where.id, ...row };
    }),
  };
  return { User, rows, ledger };
}

describe("credit ledger", () => {
  it("charges a customer and writes the matching ledger row", async () => {
    const { User, rows, ledger } = fakeUsers({ u1: { credits: 100, isAdmin: false } });
    const res = await reserveRenderCredits(User, "u1", 30, { refType: "video_task", refId: "t1", providerCostCents: 67 });
    expect(res).toEqual({ ok: true, charged: 30, isAdmin: false, balanceBefore: 100 });
    expect(rows.u1!.credits).toBe(70);
    expect(ledger).toEqual([
      expect.objectContaining({ delta: -30, reason: "render_charge", refType: "video_task", refId: "t1", providerCostCents: 67 }),
    ]);
  });

  it("never charges an admin/owner account (no markup for the owner)", async () => {
    const { User, rows, ledger } = fakeUsers({ owner: { credits: 19857, isAdmin: true } });
    const res = await reserveRenderCredits(User, "owner", 115, { refType: "video_task", refId: "t1" });
    expect(res).toMatchObject({ ok: true, charged: 0, isAdmin: true });
    expect(rows.owner!.credits).toBe(19857);
    expect(ledger).toHaveLength(0);
    expect(User.update).not.toHaveBeenCalled();
  });

  it("refuses without touching the balance when credits are short", async () => {
    const { User, rows, ledger } = fakeUsers({ u1: { credits: 10, isAdmin: false } });
    const res = await reserveRenderCredits(User, "u1", 30, {});
    expect(res).toEqual({ ok: false, balance: 10 });
    expect(rows.u1!.credits).toBe(10);
    expect(ledger).toHaveLength(0);
  });

  it("refundToOwner builds a nested refund with its ledger row, and nothing for 0", () => {
    expect(refundToOwner(0, {})).toEqual({});
    expect(refundToOwner(12, { refType: "video_task", refId: "t1", note: "boom" })).toEqual({
      user: {
        update: {
          credits: { increment: 12 },
          creditTransactions: {
            create: expect.objectContaining({ delta: 12, reason: "render_refund", refId: "t1", note: "boom" }),
          },
        },
      },
    });
  });
});
