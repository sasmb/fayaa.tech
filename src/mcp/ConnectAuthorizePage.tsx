import { useMemo, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { useAuth } from "wasp/client/auth";
import {
  approveMcpAuthorization,
  denyMcpAuthorization,
  getMcpAuthorizationRequest,
  useQuery,
} from "wasp/client/operations";
import { AlertCircle, Check, Coins, Film, Loader2, ShieldCheck } from "lucide-react";

import { setPostLoginRedirect } from "../auth/postLoginRedirect";
import { FayaaLogo } from "../client/design";

/**
 * OAuth consent screen for MCP clients. /oauth/authorize on the server sends
 * the user here with the client's request; approving mints a one-time code
 * and sends the browser back to the client.
 */
export function ConnectAuthorizePage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { data: user, isLoading: authLoading } = useAuth();

  const args = useMemo(() => {
    const q = new URLSearchParams(location.search);
    return {
      clientId: q.get("client_id") ?? "",
      redirectUri: q.get("redirect_uri") ?? "",
      codeChallenge: q.get("code_challenge") ?? "",
      state: q.get("state") ?? undefined,
      resource: q.get("resource") ?? undefined,
    };
  }, [location.search]);

  const { data: request, isLoading, error } = useQuery(getMcpAuthorizationRequest, args, {
    retry: false,
  });
  const [busy, setBusy] = useState<"allow" | "deny" | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const goSignIn = (path: "/login" | "/signup") => {
    setPostLoginRedirect(location.pathname + location.search);
    void navigate(path);
  };

  const decide = async (allow: boolean) => {
    setBusy(allow ? "allow" : "deny");
    setActionError(null);
    try {
      const { redirectUrl } = allow
        ? await approveMcpAuthorization(args)
        : await denyMcpAuthorization(args);
      window.location.assign(redirectUrl);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Something went wrong. Try again.");
      setBusy(null);
    }
  };

  return (
    <div className="min-h-screen w-full bg-fy-ink text-fy-text flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-fy-line bg-fy-surface-1 p-6 sm:p-8 shadow-2xl">
        <div className="flex items-center gap-3">
          <FayaaLogo to={null} />
        </div>

        {isLoading || authLoading ? (
          <div className="flex items-center gap-2 py-12 text-fy-muted">
            <Loader2 className="size-4 animate-spin" /> Checking the connection request…
          </div>
        ) : error || !request ? (
          <div className="py-8">
            <div className="flex items-start gap-3 rounded-xl border border-fy-danger/30 bg-fy-danger/10 p-4">
              <AlertCircle className="mt-0.5 size-5 shrink-0 text-fy-danger" />
              <div>
                <p className="font-semibold">This connection request isn't valid</p>
                <p className="mt-1 text-sm text-fy-muted">
                  {error instanceof Error ? error.message : "It may have expired."} Remove the FAYAA
                  connector in your app and add it again.
                </p>
              </div>
            </div>
          </div>
        ) : (
          <>
            <h1 className="mt-6 text-2xl font-semibold leading-tight">
              Connect <span className="text-fy-accent-300">{request.clientName}</span> to FAYAA
            </h1>
            <p className="mt-2 text-sm text-fy-muted">
              {request.clientName} is asking to use your FAYAA account. You'll return to{" "}
              <span className="font-medium text-fy-text">{request.redirectHost}</span> afterwards.
            </p>

            <ul className="mt-6 space-y-3 text-sm">
              <li className="flex gap-3">
                <Film className="mt-0.5 size-4 shrink-0 text-fy-accent-300" />
                <span>Generate Seedance and Genjutsu videos, and see and cancel your videos</span>
              </li>
              <li className="flex gap-3">
                <Coins className="mt-0.5 size-4 shrink-0 text-fy-accent-300" />
                <span>Spend your FAYAA credits on those videos and see your balance</span>
              </li>
              <li className="flex gap-3">
                <ShieldCheck className="mt-0.5 size-4 shrink-0 text-fy-accent-300" />
                <span>It can't see your password or payment details. Disconnect any time on the Connect page.</span>
              </li>
            </ul>

            {!user ? (
              <div className="mt-8 space-y-3">
                <button
                  type="button"
                  onClick={() => goSignIn("/login")}
                  className="w-full rounded-xl bg-fy-accent px-4 py-3 font-semibold text-fy-on-accent hover:bg-fy-accent-hover"
                >
                  Sign in to continue
                </button>
                <button
                  type="button"
                  onClick={() => goSignIn("/signup")}
                  className="w-full rounded-xl border border-fy-line-strong px-4 py-3 font-medium hover:bg-fy-surface-2"
                >
                  Create a free account
                </button>
              </div>
            ) : (
              <>
                <p className="mt-6 rounded-xl bg-fy-surface-2 px-4 py-3 text-sm text-fy-muted">
                  Signed in as <span className="text-fy-text">{user.email ?? user.username ?? "you"}</span>
                </p>
                {actionError && <p className="mt-3 text-sm text-fy-danger">{actionError}</p>}
                <div className="mt-6 grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void decide(false)}
                    className="rounded-xl border border-fy-line-strong px-4 py-3 font-medium hover:bg-fy-surface-2 disabled:opacity-60"
                  >
                    {busy === "deny" ? <Loader2 className="mx-auto size-4 animate-spin" /> : "Cancel"}
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void decide(true)}
                    className="flex items-center justify-center gap-2 rounded-xl bg-fy-accent px-4 py-3 font-semibold text-fy-on-accent hover:bg-fy-accent-hover disabled:opacity-60"
                  >
                    {busy === "allow" ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <>
                        <Check className="size-4" /> Allow
                      </>
                    )}
                  </button>
                </div>
              </>
            )}
            <p className="mt-6 text-xs text-fy-subtle">
              Only allow apps you trust. <Link to="/connect" className="underline hover:text-fy-muted">How FAYAA connections work</Link>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
