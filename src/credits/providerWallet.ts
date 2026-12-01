import { env } from "wasp/server";
import { emailSender } from "wasp/server/email";

/**
 * Circuit breaker for the owner's Higgsfield API wallet.
 *
 * When Higgsfield fails a render because the platform's API balance is empty,
 * we record a `Logs` row (level "provider-wallet-empty"), email the admins once,
 * and refuse new customer renders up front (before charging anyone) until a
 * render completes again or PAUSE_MS passes. Admin accounts are let through so
 * the owner can check a top-up worked.
 */

const LEVEL = "provider-wallet-empty";
const PAUSE_MS = 10 * 60 * 1000;

interface LogsDelegate {
  findFirst: (args: any) => Promise<any>;
  create: (args: any) => Promise<any>;
}
interface VideoTaskDelegate {
  findFirst: (args: any) => Promise<any>;
}

export async function recordProviderWalletEmpty(
  Logs: LogsDelegate | undefined,
  detail: string
): Promise<void> {
  console.error(`[provider-wallet] Higgsfield API wallet is empty: ${detail}`);
  if (!Logs) return;
  try {
    const recent = await Logs.findFirst({
      where: { level: LEVEL, createdAt: { gt: new Date(Date.now() - PAUSE_MS) } },
      orderBy: { createdAt: "desc" },
    });
    await Logs.create({ data: { level: LEVEL, message: detail.slice(0, 1000) } });
    if (recent) return; // already alerted for this outage
    const to = (env as { ADMIN_EMAILS?: string[] }).ADMIN_EMAILS ?? [];
    await Promise.allSettled(
      to.map((address) =>
        emailSender.send({
          to: address,
          subject: "FAYAA: Higgsfield API balance is empty, renders are paused",
          text: `Higgsfield refused a render because the platform's API balance is too low.\n\nProvider message: ${detail}\n\nCustomers were refunded automatically and new renders are paused for up to 10 minutes. Top up the API balance at https://cloud.higgsfield.ai (this is separate from the Higgsfield web plan).`,
          html: `<p>Higgsfield refused a render because the platform's API balance is too low.</p><p>Provider message: ${escapeHtml(detail)}</p><p>Customers were refunded automatically and new renders are paused for up to 10 minutes. Top up the API balance at <a href="https://cloud.higgsfield.ai">cloud.higgsfield.ai</a> (this is separate from the Higgsfield web plan).</p>`,
        })
      )
    );
  } catch (err) {
    console.error("[provider-wallet] Could not record the outage:", err);
  }
}

/** True while the provider wallet is known to be empty and nothing has rendered since. */
export async function providerWalletPaused(entities: {
  Logs?: LogsDelegate;
  VideoTask?: VideoTaskDelegate;
}): Promise<boolean> {
  if (!entities.Logs) return false;
  try {
    const last = await entities.Logs.findFirst({
      where: { level: LEVEL, createdAt: { gt: new Date(Date.now() - PAUSE_MS) } },
      orderBy: { createdAt: "desc" },
    });
    if (!last) return false;
    if (!entities.VideoTask) return true;
    const renderedSince = await entities.VideoTask.findFirst({
      where: { status: "COMPLETED", updatedAt: { gt: last.createdAt } },
      select: { id: true },
    });
    return !renderedSince;
  } catch {
    return false;
  }
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
