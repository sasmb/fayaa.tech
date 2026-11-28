import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { config, env } from "wasp/client";
import { useAuth } from "wasp/client/auth";
import {
  createMcpApiKey,
  getMcpConnections,
  revokeMcpConnection,
  useQuery,
} from "wasp/client/operations";
import { Check, Copy, KeyRound, Loader2, Plug, Trash2 } from "lucide-react";

import { FayaaLogo } from "../client/design";

/** https://mcp.fayaa.tech/mcp in production, the local server in development. */
export function mcpServerUrl(): string {
  if (env.REACT_APP_MCP_URL) return env.REACT_APP_MCP_URL;
  const api = config.apiUrl.replace(/\/+$/, "");
  return /\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(api) ? `${api}/mcp` : "https://mcp.fayaa.tech/mcp";
}

function CopyButton({ value, label = "Copy" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        });
      }}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-fy-line-strong px-3 py-1.5 text-xs font-medium hover:bg-fy-surface-3"
    >
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      {copied ? "Copied" : label}
    </button>
  );
}

function Code({ children }: { children: string }) {
  return (
    <div className="mt-3 flex items-start gap-3 rounded-xl border border-fy-line bg-fy-ink p-3">
      <pre className="min-w-0 flex-1 overflow-x-auto whitespace-pre text-[13px] leading-relaxed text-fy-text">
        <code>{children}</code>
      </pre>
      <CopyButton value={children} />
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-fy-line bg-fy-surface-1 p-5 sm:p-6">
      <h2 className="text-lg font-semibold">{title}</h2>
      <div className="mt-3 text-sm leading-relaxed text-fy-muted">{children}</div>
    </section>
  );
}

const TOOLS: [string, string][] = [
  ["fayaa_generate_video", "Start a Seedance (text to video) or Genjutsu (motion transfer) video"],
  ["fayaa_get_video_status", "Check progress and get the download link when it's done"],
  ["fayaa_estimate_cost", "See the credit cost before generating"],
  ["fayaa_get_account", "Credit balance and plan"],
  ["fayaa_list_videos", "Your recent videos"],
  ["fayaa_list_models", "Models, limits and example prices"],
  ["fayaa_cancel_video", "Stop a render and refund its credits"],
];

function ManageConnections() {
  const { data: connections, isLoading } = useQuery(getMcpConnections);
  const [label, setLabel] = useState("");
  const [newKey, setNewKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const { apiKey } = await createMcpApiKey({ label: label || "API key" });
      setNewKey(apiKey);
      setLabel("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't create the key.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title="Your connections">
      <p>Apps you've allowed and API keys you've made. Removing one disconnects it straight away.</p>

      {isLoading ? (
        <div className="mt-4 flex items-center gap-2"><Loader2 className="size-4 animate-spin" /> Loading…</div>
      ) : connections && connections.length > 0 ? (
        <ul className="mt-4 divide-y divide-fy-line rounded-xl border border-fy-line">
          {connections.map((c) => (
            <li key={c.id} className="flex items-center gap-3 px-4 py-3">
              {c.kind === "api_key" ? (
                <KeyRound className="size-4 shrink-0 text-fy-accent-300" />
              ) : (
                <Plug className="size-4 shrink-0 text-fy-accent-300" />
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium text-fy-text">{c.label}</p>
                <p className="text-xs text-fy-subtle">
                  {c.kind === "api_key" ? "API key" : "Connected app"} · added{" "}
                  {new Date(c.createdAt).toLocaleDateString()}
                  {c.lastUsedAt ? ` · last used ${new Date(c.lastUsedAt).toLocaleDateString()}` : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void revokeMcpConnection({ id: c.id })}
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs text-fy-danger hover:bg-fy-danger/10"
              >
                <Trash2 className="size-3.5" /> Remove
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 text-fy-subtle">Nothing connected yet.</p>
      )}

      <div className="mt-6">
        <h3 className="font-medium text-fy-text">Create an API key</h3>
        <p className="mt-1">
          For tools that can't sign in with OAuth. Send it as <code className="text-fy-text">Authorization: Bearer &lt;key&gt;</code>.
          It can spend your credits, so keep it secret.
        </p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            maxLength={80}
            placeholder="Name, e.g. n8n workflow"
            className="min-w-0 flex-1 rounded-xl border border-fy-line-strong bg-fy-ink px-3 py-2 text-fy-text placeholder:text-fy-subtle"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => void create()}
            className="rounded-xl bg-fy-accent px-4 py-2 font-semibold text-fy-on-accent hover:bg-fy-accent-hover disabled:opacity-60"
          >
            {busy ? <Loader2 className="mx-auto size-4 animate-spin" /> : "Create key"}
          </button>
        </div>
        {error && <p className="mt-2 text-fy-danger">{error}</p>}
        {newKey && (
          <div className="mt-4 rounded-xl border border-fy-accent/40 bg-fy-accent/10 p-3">
            <p className="text-fy-text">Copy this key now. You won't see it again.</p>
            <Code>{newKey}</Code>
          </div>
        )}
      </div>
    </Section>
  );
}

/** Public setup guide for the FAYAA MCP server, plus key and connection management when signed in. */
export function ConnectPage() {
  const { data: user } = useAuth();
  const url = mcpServerUrl();

  return (
    <div className="min-h-screen w-full bg-fy-ink text-fy-text">
      <div className="mx-auto max-w-3xl px-4 py-10 sm:py-16">
        <div className="flex items-center justify-between">
          <FayaaLogo />
          <Link to={user ? "/studio" : "/login"} className="text-sm text-fy-muted hover:text-fy-text">
            {user ? "Open studio" : "Sign in"}
          </Link>
        </div>

        <p className="mt-10 text-xs font-semibold uppercase tracking-[0.2em] text-fy-accent-300">FAYAA MCP</p>
        <h1 className="mt-3 text-3xl font-semibold leading-tight sm:text-4xl">
          Make FAYAA videos from Claude, ChatGPT, Cursor and other AI tools
        </h1>
        <p className="mt-4 text-fy-muted">
          Connect your FAYAA account once and ask your assistant for a video. It uses your own credits, shows the
          cost first, and your videos also appear in the studio.
        </p>

        <div className="mt-6 rounded-2xl border border-fy-line-strong bg-fy-surface-1 p-4">
          <p className="text-xs uppercase tracking-wider text-fy-subtle">Server URL</p>
          <div className="mt-2 flex items-center gap-3">
            <code className="min-w-0 flex-1 truncate text-base text-fy-text">{url}</code>
            <CopyButton value={url} />
          </div>
        </div>

        <div className="mt-8 space-y-5">
          <Section title="Claude (web, desktop and mobile)">
            <ol className="list-decimal space-y-1 pl-5">
              <li>Open Settings, then Connectors, and choose Add custom connector.</li>
              <li>Name it FAYAA and paste the server URL above.</li>
              <li>Click Connect, sign in to FAYAA and press Allow.</li>
            </ol>
            <p className="mt-2">Then ask something like “Make a 10 second Seedance video of a neon city in the rain, 16:9”.</p>
          </Section>

          <Section title="Claude Code">
            <Code>{`claude mcp add --transport http fayaa ${url}`}</Code>
            <p className="mt-2">Run <code className="text-fy-text">/mcp</code> in Claude Code and pick fayaa to sign in.</p>
          </Section>

          <Section title="Cursor, VS Code, ChatGPT and other MCP clients">
            <p>Add a remote (Streamable HTTP) MCP server with the URL above. Clients that support OAuth open the FAYAA sign-in page on their own. For Cursor's mcp.json:</p>
            <Code>{JSON.stringify({ mcpServers: { fayaa: { url } } }, null, 2)}</Code>
            <p className="mt-2">If a tool only takes a header, create an API key below and use:</p>
            <Code>{JSON.stringify({ mcpServers: { fayaa: { url, headers: { Authorization: "Bearer YOUR_FAYAA_API_KEY" } } } }, null, 2)}</Code>
          </Section>

          <Section title="What your assistant can do">
            <ul className="space-y-2">
              {TOOLS.map(([name, desc]) => (
                <li key={name}>
                  <code className="text-fy-text">{name}</code>
                  <span> · {desc}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3">
              Videos cost the same credits as in the studio, and failed or canceled videos are refunded automatically.
              Genjutsu needs a public link to the source video and to 1 to 4 reference images.
            </p>
          </Section>

          {user ? (
            <ManageConnections />
          ) : (
            <Section title="Your connections">
              <p>
                <Link to="/login" className="text-fy-accent-300 underline">Sign in</Link> to see connected apps or create
                an API key.
              </p>
            </Section>
          )}
        </div>
      </div>
    </div>
  );
}
