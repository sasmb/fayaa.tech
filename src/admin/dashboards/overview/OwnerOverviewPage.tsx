import { type ApexOptions } from "apexcharts";
import {
  AlertTriangle,
  CalendarClock,
  CreditCard,
  DollarSign,
  Film,
  RefreshCw,
  Repeat,
  Search,
  TrendingUp,
  UserPlus,
  Users,
  Wallet,
  Zap,
} from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import ReactApexChart from "react-apexcharts";
import { type AuthUser } from "wasp/auth";
import {
  getAdminOverview,
  syncStripePayments,
  useQuery,
} from "wasp/client/operations";
import { Button } from "../../../client/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../../../client/components/ui/card";
import { cn } from "../../../client/utils";
import { DefaultLayout } from "../../layout/DefaultLayout";
import { formatMoney } from "../../overview/format";
import {
  type AdminOverview,
  type OverviewActivity,
  type OverviewUserRow,
} from "../../overview/overviewMath";

const REFRESH_MS = 30_000;
const USERS_PAGE = 25;

export function OwnerOverviewPage({ user }: { user: AuthUser }) {
  const {
    data,
    isLoading,
    isFetching,
    error,
    refetch,
  } = useQuery(getAdminOverview, undefined, {
    refetchInterval: REFRESH_MS,
  });
  const [syncState, setSyncState] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  const onSync = async () => {
    setSyncing(true);
    setSyncState(null);
    try {
      const res = await syncStripePayments();
      setSyncState(
        `Synced ${res.imported} paid invoices from Stripe${
          res.skipped ? ` (${res.skipped} with no charge skipped)` : ""
        }.`,
      );
      await refetch();
    } catch (err: unknown) {
      setSyncState(err instanceof Error ? err.message : "Stripe sync failed.");
    } finally {
      setSyncing(false);
    }
  };

  return (
    <DefaultLayout user={user}>
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div>
            <h1 className="font-display text-3xl font-bold tracking-tight text-foreground">
              Founder's console
            </h1>
            <p className="text-muted-foreground text-sm">
              Users, signups, subscriptions, revenue and what it costs to run
              FAYAA.{" "}
              {data && (
                <span>
                  Updated {formatTime(data.generatedAt)}, refreshes every 30s.
                </span>
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => refetch()}
              disabled={isFetching}
            >
              <RefreshCw className={cn(isFetching && "animate-spin")} />
              Refresh
            </Button>
            <Button size="sm" onClick={onSync} disabled={syncing}>
              <CreditCard />
              {syncing ? "Syncing…" : "Sync payments from Stripe"}
            </Button>
          </div>
        </div>

        {syncState && (
          <div className="bg-muted text-foreground rounded-md px-4 py-2 text-sm">
            {syncState}
          </div>
        )}

        {error && (
          <Card>
            <CardContent className="py-6">
              <p className="text-destructive font-semibold">
                Couldn't load the overview
              </p>
              <p className="text-muted-foreground text-sm">{error.message}</p>
            </CardContent>
          </Card>
        )}

        {isLoading && !data && (
          <p className="text-muted-foreground text-sm">Loading overview…</p>
        )}

        {data && <OverviewBody data={data} />}
      </div>
    </DefaultLayout>
  );
}

type ConsoleTab = "overview" | "subscriptions" | "users" | "revenue" | "activity";

const TABS: { id: ConsoleTab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "subscriptions", label: "Subscriptions" },
  { id: "users", label: "Users & signups" },
  { id: "revenue", label: "Revenue" },
  { id: "activity", label: "Activity" },
];

function readTab(): ConsoleTab {
  try {
    const h = window.location.hash.replace("#", "");
    return (TABS.find((t) => t.id === h)?.id ?? "overview") as ConsoleTab;
  } catch {
    return "overview";
  }
}

function OverviewBody({ data }: { data: AdminOverview }) {
  const [tab, setTabState] = useState<ConsoleTab>(readTab);
  const setTab = (t: ConsoleTab) => {
    setTabState(t);
    try {
      window.history.replaceState(null, "", `#${t}`);
    } catch {
      /* ignore */
    }
  };
  const { totals } = data;

  return (
    <>
      {totals.mixedCurrencies && (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm">
          Payments exist in more than one currency. Headline totals only
          include {totals.currency.toUpperCase()}; the Revenue tab shows each
          currency.
        </div>
      )}

      <nav
        className="border-border flex gap-1 overflow-x-auto border-b"
        aria-label="Console sections"
      >
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={cn(
              "-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium transition-colors",
              tab === t.id
                ? "border-primary text-foreground"
                : "text-muted-foreground hover:text-foreground border-transparent",
            )}
          >
            {t.label}
          </button>
        ))}
      </nav>

      {tab === "overview" && <OverviewTab data={data} />}
      {tab === "subscriptions" && <SubscriptionsTab data={data} />}
      {tab === "users" && <UsersTab data={data} />}
      {tab === "revenue" && <RevenueTab data={data} />}
      {tab === "activity" && <ActivityCard items={data.activity} />}

      <p className="text-muted-foreground text-xs">
        Revenue is every successful payment recorded in the database, from
        any payment provider (use "Sync payments from Stripe" to backfill
        older Stripe invoices; refunds made in a provider's dashboard aren't
        subtracted). Monthly recurring revenue (MRR) uses each subscriber's
        latest subscription payment, with annual plans divided by 12. Spend
        is estimated from each render's credit price (30 credits per $1 of
        provider cost, times the 1.5x markup), counting finished and running
        renders; failed renders are refunded and assumed free.
      </p>
    </>
  );
}

function OverviewTab({ data }: { data: AdminOverview }) {
  const { totals, subscriptions: subs } = data;
  const money = (cents: number) => formatMoney(cents, totals.currency);
  const margin =
    totals.revenueCents > 0
      ? Math.round((totals.profitCents / totals.revenueCents) * 100)
      : null;

  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          icon={<Users />}
          label="Total users"
          value={totals.users.toLocaleString()}
          sub={`${totals.activeUsers7d} active this week`}
        />
        <StatCard
          icon={<UserPlus />}
          label="Signups"
          value={`+${totals.newUsersToday} today`}
          sub={`+${totals.newUsers7d} this week · +${totals.newUsers30d} in 30 days`}
        />
        <StatCard
          icon={<Repeat />}
          label="Paying subscribers"
          value={subs.live.toLocaleString()}
          sub={`${subs.counts.past_due} past due · ${subs.counts.cancel_at_period_end} cancelling`}
        />
        <StatCard
          icon={<CalendarClock />}
          label="Monthly recurring revenue"
          value={money(subs.mrrCents)}
          sub={`${money(subs.arrCents)} a year at this rate`}
        />
        <StatCard
          icon={<DollarSign />}
          label="Total revenue"
          value={money(totals.revenueCents)}
          sub={`${money(totals.revenue30dCents)} in the last 30 days`}
        />
        <StatCard
          icon={<Wallet />}
          label="Provider spend (est.)"
          value={formatMoney(totals.spendCents, "usd")}
          sub={`${formatMoney(totals.spend30dCents, "usd")} in the last 30 days`}
        />
        <StatCard
          icon={<TrendingUp />}
          label="Net (revenue − spend)"
          value={money(totals.profitCents)}
          sub={margin === null ? "No revenue yet" : `${margin}% margin`}
          tone={totals.profitCents >= 0 ? "good" : "bad"}
        />
        <StatCard
          icon={<Film />}
          label="Generations"
          value={totals.generations.toLocaleString()}
          sub={`${totals.completedGenerations} done · ${totals.failedGenerations} failed · ${totals.inProgressGenerations} running`}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader>
            <CardTitle>Revenue vs spend, last 30 days</CardTitle>
            <CardDescription>Daily, UTC</CardDescription>
          </CardHeader>
          <CardContent>
            <MoneyChart data={data} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Signups and generations</CardTitle>
            <CardDescription>Daily, last 30 days</CardDescription>
          </CardHeader>
          <CardContent>
            <VolumeChart data={data} />
          </CardContent>
        </Card>
      </div>

      <ActivityCard items={data.activity.slice(0, 12)} />
    </>
  );
}

const STATUS_LABELS: Record<string, string> = {
  active: "Active",
  cancel_at_period_end: "Cancelling",
  past_due: "Past due",
  deleted: "Cancelled",
  unknown: "No status",
};

const SUB_STATUS_STYLES: Record<string, string> = {
  active: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  cancel_at_period_end: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  past_due: "bg-red-500/15 text-red-600 dark:text-red-400",
  deleted: "bg-muted text-muted-foreground",
};

function SubStatusBadge({ status }: { status: string }) {
  return (
    <span
      className={cn(
        "inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase",
        SUB_STATUS_STYLES[status] ?? "bg-muted text-muted-foreground",
      )}
    >
      {STATUS_LABELS[status] ?? status}
    </span>
  );
}

function SubscriptionsTab({ data }: { data: AdminOverview }) {
  const subs = data.subscriptions;
  const money = (cents: number) => formatMoney(cents, subs.currency);
  const [statusFilter, setStatusFilter] = useState<string>("live");
  const [limit, setLimit] = useState(USERS_PAGE);
  const rows = subs.rows.filter((r) =>
    statusFilter === "all"
      ? true
      : statusFilter === "live"
        ? r.status !== "deleted"
        : r.status === statusFilter,
  );

  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          icon={<CalendarClock />}
          label="MRR"
          value={money(subs.mrrCents)}
          sub={
            subs.otherMrr.length
              ? `+ ${subs.otherMrr.map((m) => formatMoney(m.mrrCents, m.currency)).join(" + ")}`
              : `${money(subs.arrCents)} a year at this rate`
          }
        />
        <StatCard
          icon={<Repeat />}
          label="Paying subscribers"
          value={subs.live.toLocaleString()}
          sub={`+${subs.new30d} new in 30 days`}
        />
        <StatCard
          icon={<AlertTriangle />}
          label="Needs attention"
          value={`${subs.counts.past_due} past due`}
          sub={`${subs.counts.cancel_at_period_end} cancelling · ${subs.counts.deleted} cancelled`}
          tone={subs.counts.past_due > 0 ? "bad" : undefined}
        />
        <StatCard
          icon={<CreditCard />}
          label="Renewing in 7 days"
          value={subs.renewalsNext7d.toLocaleString()}
          sub={`${money(subs.renewalsNext7dCents)} expected`}
        />
      </div>

      {subs.withoutPayment > 0 && (
        <div className="bg-muted text-foreground rounded-md px-4 py-2 text-sm">
          {subs.withoutPayment} paying subscriber
          {subs.withoutPayment === 1 ? " has" : "s have"} no recorded payment
          yet, so MRR leaves them out. Syncing payments usually fixes this.
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 2xl:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>By plan</CardTitle>
            <CardDescription>Active, cancelling and past due</CardDescription>
          </CardHeader>
          <CardContent>
            <table className="w-full text-left text-sm">
              <thead className="text-muted-foreground border-b text-xs uppercase">
                <tr>
                  <th className="py-2 pr-3 font-medium">Plan</th>
                  <th className="py-2 pr-3 text-right font-medium">Subscribers</th>
                  <th className="py-2 text-right font-medium">MRR</th>
                </tr>
              </thead>
              <tbody>
                {subs.byPlan.map((p) => (
                  <tr key={p.plan} className="border-b last:border-0">
                    <td className="py-2 pr-3">{planLabel(p.plan)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {p.subscribers}
                    </td>
                    <td className="py-2 text-right tabular-nums">
                      {money(p.mrrCents)}
                    </td>
                  </tr>
                ))}
                {subs.byPlan.length === 0 && (
                  <tr>
                    <td colSpan={3} className="text-muted-foreground py-6 text-center">
                      No subscribers yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </CardContent>
        </Card>

        <Card className="2xl:col-span-2">
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle>Subscribers</CardTitle>
              <CardDescription>
                Problems first, then by next renewal. {rows.length} shown.
              </CardDescription>
            </div>
            <select
              className="border-input bg-background rounded-md border px-2 py-1.5 text-sm"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setLimit(USERS_PAGE);
              }}
            >
              <option value="live">Current</option>
              <option value="active">Active</option>
              <option value="past_due">Past due</option>
              <option value="cancel_at_period_end">Cancelling</option>
              <option value="deleted">Cancelled</option>
              <option value="all">Everyone who subscribed</option>
            </select>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-left text-sm">
                <thead className="text-muted-foreground border-b text-xs uppercase">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Subscriber</th>
                    <th className="py-2 pr-3 font-medium">Plan</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                    <th className="py-2 pr-3 font-medium">Paid via</th>
                    <th className="py-2 pr-3 text-right font-medium">Per month</th>
                    <th className="py-2 pr-3 text-right font-medium">Lifetime</th>
                    <th className="py-2 font-medium">Next renewal</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, limit).map((r) => (
                    <tr key={r.userId} className="border-b last:border-0">
                      <td className="py-2 pr-3">
                        <div className="text-foreground max-w-[220px] truncate font-medium">
                          {r.userLabel}
                        </div>
                        <div className="text-muted-foreground text-xs">
                          {r.subscribedSince
                            ? `Since ${formatDate(r.subscribedSince)}`
                            : "No payment recorded"}
                        </div>
                      </td>
                      <td className="py-2 pr-3">{planLabel(r.plan)}</td>
                      <td className="py-2 pr-3">
                        <SubStatusBadge status={r.status} />
                      </td>
                      <td className="py-2 pr-3 capitalize">{r.provider ?? "—"}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">
                        {r.monthlyCents !== null && r.currency
                          ? formatMoney(r.monthlyCents, r.currency)
                          : "—"}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">
                        {r.lifetimeCents && r.currency
                          ? formatMoney(r.lifetimeCents, r.currency)
                          : "—"}
                      </td>
                      <td className="text-muted-foreground py-2 text-xs">
                        {r.nextRenewalAt ? formatDate(r.nextRenewalAt) : "—"}
                      </td>
                    </tr>
                  ))}
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={7} className="text-muted-foreground py-6 text-center">
                        Nobody in this group.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {rows.length > limit && (
              <div className="mt-3 flex justify-center">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setLimit((l) => l + USERS_PAGE)}
                >
                  Show more
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}

function UsersTab({ data }: { data: AdminOverview }) {
  const { totals } = data;
  const recent = useMemo(
    () =>
      [...data.users]
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, 20),
    [data.users],
  );
  const conversion =
    totals.users > 0 ? Math.round((totals.payingUsers / totals.users) * 100) : 0;
  const rendered = data.users.filter((u) => u.generations > 0).length;

  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          icon={<UserPlus />}
          label="Signups today"
          value={totals.newUsersToday.toLocaleString()}
          sub={`+${totals.newUsers7d} this week · +${totals.newUsers30d} in 30 days`}
        />
        <StatCard
          icon={<Users />}
          label="Total users"
          value={totals.users.toLocaleString()}
          sub={`${totals.activeUsers7d} active this week`}
        />
        <StatCard
          icon={<Film />}
          label="Made a video"
          value={rendered.toLocaleString()}
          sub={
            totals.users
              ? `${Math.round((rendered / totals.users) * 100)}% of all users`
              : "No users yet"
          }
        />
        <StatCard
          icon={<DollarSign />}
          label="Signup → paid"
          value={`${conversion}%`}
          sub={`${totals.payingUsers} of ${totals.users} have paid`}
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Newest signups</CardTitle>
          <CardDescription>The last 20 people to join</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] text-left text-sm">
              <thead className="text-muted-foreground border-b text-xs uppercase">
                <tr>
                  <th className="py-2 pr-3 font-medium">User</th>
                  <th className="py-2 pr-3 font-medium">Joined</th>
                  <th className="py-2 pr-3 text-right font-medium">Renders</th>
                  <th className="py-2 pr-3 text-right font-medium">Credits</th>
                  <th className="py-2 pr-3 font-medium">Plan</th>
                  <th className="py-2 text-right font-medium">Paid</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((u) => (
                  <tr key={u.id} className="border-b last:border-0">
                    <td className="text-foreground max-w-[240px] truncate py-2 pr-3 font-medium">
                      {u.email ?? u.username ?? u.id}
                    </td>
                    <td className="text-muted-foreground py-2 pr-3 text-xs">
                      {timeAgo(u.createdAt)}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {u.generations}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {u.credits.toLocaleString()}
                    </td>
                    <td className="py-2 pr-3">
                      {u.plan ? planLabel(u.plan) : (
                        <span className="text-muted-foreground">Free</span>
                      )}
                    </td>
                    <td className="py-2 text-right tabular-nums">
                      {u.revenueCents
                        ? formatMoney(u.revenueCents, totals.currency)
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <UsersCard rows={data.users} currency={totals.currency} />
    </>
  );
}

function RevenueTab({ data }: { data: AdminOverview }) {
  const { totals } = data;
  const money = (cents: number) => formatMoney(cents, totals.currency);
  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          icon={<DollarSign />}
          label="Total revenue"
          value={money(totals.revenueCents)}
          sub={`${money(totals.revenue30dCents)} in the last 30 days`}
        />
        <StatCard
          icon={<CalendarClock />}
          label="MRR"
          value={money(data.subscriptions.mrrCents)}
          sub="From current subscribers"
        />
        <StatCard
          icon={<Zap />}
          label="Unspent credits"
          value={totals.creditsOutstanding.toLocaleString()}
          sub={`≈ ${formatMoney(Math.round((totals.creditsOutstanding / 30) * 100), "usd")} of renders owed`}
        />
        <StatCard
          icon={<UserPlus />}
          label="Revenue per paying user"
          value={
            totals.payingUsers > 0
              ? money(Math.round(totals.revenueCents / totals.payingUsers))
              : "—"
          }
          sub={
            totals.users > 0
              ? `${money(Math.round(totals.revenueCents / totals.users))} across all users`
              : "No users yet"
          }
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Revenue by payment provider</CardTitle>
          <CardDescription>Each provider and currency, all time</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] text-left text-sm">
              <thead className="text-muted-foreground border-b text-xs uppercase">
                <tr>
                  <th className="py-2 pr-3 font-medium">Provider</th>
                  <th className="py-2 pr-3 font-medium">Currency</th>
                  <th className="py-2 pr-3 text-right font-medium">Payments</th>
                  <th className="py-2 pr-3 text-right font-medium">Subscriptions</th>
                  <th className="py-2 pr-3 text-right font-medium">Credit packs</th>
                  <th className="py-2 pr-3 text-right font-medium">Total</th>
                  <th className="py-2 text-right font-medium">Last 30 days</th>
                </tr>
              </thead>
              <tbody>
                {data.revenueByProvider.map((r) => (
                  <tr key={`${r.provider}:${r.currency}`} className="border-b last:border-0">
                    <td className="py-2 pr-3 font-medium capitalize">{r.provider}</td>
                    <td className="py-2 pr-3 uppercase">{r.currency}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{r.payments}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {formatMoney(r.subscriptionCents, r.currency)}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {formatMoney(r.creditsCents, r.currency)}
                    </td>
                    <td className="py-2 pr-3 text-right font-semibold tabular-nums">
                      {formatMoney(r.totalCents, r.currency)}
                    </td>
                    <td className="py-2 text-right tabular-nums">
                      {formatMoney(r.last30dCents, r.currency)}
                    </td>
                  </tr>
                ))}
                {data.revenueByProvider.length === 0 && (
                  <tr>
                    <td colSpan={7} className="text-muted-foreground py-6 text-center">
                      No payments recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Revenue vs spend, last 30 days</CardTitle>
          <CardDescription>Daily, UTC</CardDescription>
        </CardHeader>
        <CardContent>
          <MoneyChart data={data} />
        </CardContent>
      </Card>
    </>
  );
}

function planLabel(plan: string | null): string {
  if (!plan) return "—";
  return plan
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function StatCard({
  icon,
  label,
  value,
  sub,
  tone,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  sub?: string;
  tone?: "good" | "bad";
}) {
  return (
    <Card>
      <CardContent className="flex items-start gap-4 py-5">
        <div className="bg-muted flex size-11 shrink-0 items-center justify-center rounded-full [&_svg]:size-5">
          {icon}
        </div>
        <div className="min-w-0">
          <p className="text-muted-foreground text-sm font-medium">{label}</p>
          <p
            className={cn("text-foreground truncate text-2xl font-bold", {
              "text-success": tone === "good",
              "text-destructive": tone === "bad",
            })}
          >
            {value}
          </p>
          {sub && <p className="text-muted-foreground text-xs">{sub}</p>}
        </div>
      </CardContent>
    </Card>
  );
}

const baseChart: ApexOptions = {
  chart: {
    fontFamily: "system-ui, sans-serif",
    toolbar: { show: false },
    zoom: { enabled: false },
  },
  dataLabels: { enabled: false },
  legend: { position: "top", horizontalAlign: "left" },
  grid: { strokeDashArray: 4 },
  tooltip: { theme: "dark" },
};

function shortDate(iso: string) {
  const d = new Date(`${iso}T00:00:00Z`);
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

function MoneyChart({ data }: { data: AdminOverview }) {
  const { options, series } = useMemo(() => {
    const categories = data.daily.map((d) => shortDate(d.date));
    return {
      options: {
        ...baseChart,
        colors: ["#FF5B1F", "#FFB547"],
        stroke: { width: 2, curve: "smooth" },
        fill: { type: "gradient", gradient: { opacityFrom: 0.35, opacityTo: 0 } },
        xaxis: { categories, tickAmount: 6, labels: { rotate: 0 } },
        yaxis: {
          min: 0,
          labels: { formatter: (v: number) => `$${v.toFixed(0)}` },
        },
        tooltip: {
          theme: "dark",
          y: { formatter: (v: number) => `$${v.toFixed(2)}` },
        },
      } satisfies ApexOptions,
      series: [
        { name: "Revenue", data: data.daily.map((d) => d.revenueCents / 100) },
        { name: "Spend (est.)", data: data.daily.map((d) => d.spendCents / 100) },
      ],
    };
  }, [data]);
  return <ReactApexChart options={options} series={series} type="area" height={300} />;
}

function VolumeChart({ data }: { data: AdminOverview }) {
  const { options, series } = useMemo(() => {
    const categories = data.daily.map((d) => shortDate(d.date));
    return {
      options: {
        ...baseChart,
        colors: ["#34D399", "#8B5CF6"],
        plotOptions: { bar: { columnWidth: "70%", borderRadius: 2 } },
        xaxis: { categories, tickAmount: 4, labels: { rotate: 0 } },
        yaxis: { min: 0, forceNiceScale: true },
      } satisfies ApexOptions,
      series: [
        { name: "Signups", data: data.daily.map((d) => d.signups) },
        { name: "Generations", data: data.daily.map((d) => d.generations) },
      ],
    };
  }, [data]);
  return <ReactApexChart options={options} series={series} type="bar" height={300} />;
}

function UsersCard({
  rows,
  currency,
}: {
  rows: OverviewUserRow[];
  currency: string;
}) {
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(USERS_PAGE);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.email?.toLowerCase().includes(q) ||
        r.username?.toLowerCase().includes(q) ||
        r.id.toLowerCase().startsWith(q),
    );
  }, [rows, search]);
  const visible = filtered.slice(0, limit);
  const money = (c: number) => formatMoney(c, currency);

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle>Clients</CardTitle>
          <CardDescription>
            Sorted by what they've paid. {filtered.length} of {rows.length}{" "}
            shown.
          </CardDescription>
        </div>
        <label className="border-input bg-background flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm">
          <Search className="text-muted-foreground size-4" />
          <input
            className="w-48 bg-transparent outline-none"
            placeholder="Search email or username"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setLimit(USERS_PAGE);
            }}
          />
        </label>
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="text-muted-foreground border-b text-xs uppercase">
              <tr>
                <th className="py-2 pr-3 font-medium">User</th>
                <th className="py-2 pr-3 font-medium">Plan</th>
                <th className="py-2 pr-3 text-right font-medium">Paid</th>
                <th className="py-2 pr-3 text-right font-medium">Spend</th>
                <th className="py-2 pr-3 text-right font-medium">Net</th>
                <th className="py-2 pr-3 text-right font-medium">Renders</th>
                <th className="py-2 pr-3 text-right font-medium">Credits</th>
                <th className="py-2 font-medium">Last active</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => (
                <tr key={r.id} className="border-b last:border-0">
                  <td className="py-2 pr-3">
                    <div className="text-foreground max-w-[220px] truncate font-medium">
                      {r.email ?? r.username ?? r.id}
                      {r.isAdmin && (
                        <span className="bg-muted ml-2 rounded px-1.5 py-0.5 text-[10px] uppercase">
                          admin
                        </span>
                      )}
                    </div>
                    <div className="text-muted-foreground text-xs">
                      Joined {formatDate(r.createdAt)}
                    </div>
                  </td>
                  <td className="py-2 pr-3">
                    {r.plan ? (
                      <span>
                        {r.plan}
                        {r.subscriptionStatus && (
                          <span className="text-muted-foreground text-xs">
                            {" "}
                            ({r.subscriptionStatus})
                          </span>
                        )}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">Free</span>
                    )}
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    {r.revenueCents ? money(r.revenueCents) : "—"}
                    {r.payments > 1 && (
                      <div className="text-muted-foreground text-xs">
                        {r.payments} payments
                      </div>
                    )}
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    {r.spendCents ? formatMoney(r.spendCents, "usd") : "—"}
                  </td>
                  <td
                    className={cn("py-2 pr-3 text-right tabular-nums", {
                      "text-success": r.profitCents > 0,
                      "text-destructive": r.profitCents < 0,
                    })}
                  >
                    {r.profitCents ? money(r.profitCents) : "—"}
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    {r.generations}
                    {r.failedGenerations > 0 && (
                      <div className="text-muted-foreground text-xs">
                        {r.failedGenerations} failed
                      </div>
                    )}
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    {r.credits.toLocaleString()}
                  </td>
                  <td className="text-muted-foreground py-2 text-xs">
                    {r.lastActiveAt ? timeAgo(r.lastActiveAt) : "Never"}
                  </td>
                </tr>
              ))}
              {visible.length === 0 && (
                <tr>
                  <td colSpan={8} className="text-muted-foreground py-6 text-center">
                    No users match.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {filtered.length > limit && (
          <div className="mt-3 flex justify-center">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setLimit((l) => l + USERS_PAGE)}
            >
              Show more
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

const STATUS_STYLES: Record<string, string> = {
  COMPLETED: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  FAILED: "bg-red-500/15 text-red-600 dark:text-red-400",
};

function ActivityCard({ items }: { items: OverviewActivity[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Live activity</CardTitle>
        <CardDescription>Latest signups, payments and renders</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="flex max-h-[640px] flex-col gap-3 overflow-y-auto pr-1">
          {items.map((a) => (
            <li key={a.id} className="flex gap-3">
              <div className="bg-muted mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full [&_svg]:size-4">
                {a.type === "signup" ? (
                  <UserPlus />
                ) : a.type === "payment" ? (
                  <DollarSign />
                ) : (
                  <Film />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-foreground truncate text-sm font-medium">
                    {a.title}
                  </p>
                  <span className="text-muted-foreground shrink-0 text-xs">
                    {timeAgo(a.at)}
                  </span>
                </div>
                <p className="text-muted-foreground truncate text-xs">
                  {a.userLabel}
                </p>
                {a.detail && (
                  <p className="text-muted-foreground line-clamp-2 text-xs italic">
                    {a.detail}
                  </p>
                )}
                {a.status && (
                  <span
                    className={cn(
                      "mt-1 inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase",
                      STATUS_STYLES[a.status] ?? "bg-sky-500/15 text-sky-600 dark:text-sky-400",
                    )}
                  >
                    {a.status.replaceAll("_", " ").toLowerCase()}
                  </span>
                )}
              </div>
            </li>
          ))}
          {items.length === 0 && (
            <li className="text-muted-foreground text-sm">No activity yet.</li>
          )}
        </ul>
      </CardContent>
    </Card>
  );
}

function formatDate(d: Date | string) {
  return new Date(d).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function formatTime(d: Date | string) {
  return new Date(d).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

function timeAgo(d: Date | string) {
  const diff = Date.now() - new Date(d).getTime();
  const min = Math.round(diff / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min}m ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h}h ago`;
  const days = Math.round(h / 24);
  if (days < 30) return `${days}d ago`;
  return formatDate(d);
}
