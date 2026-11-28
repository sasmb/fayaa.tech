import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router";
import { useAuth } from "wasp/client/auth";

import { peekPostLoginRedirect, takePostLoginRedirect } from "./postLoginRedirect";

/**
 * Once signed in, sends the user back to the page that asked for it (the MCP
 * consent screen), whichever way they signed in. Google sign-in always lands on
 * /studio, so this catches that too. The saved path is cleared on arrival.
 */
export function PendingLoginRedirect() {
  const { data: user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  useEffect(() => {
    if (!user) return;
    const pending = peekPostLoginRedirect();
    if (!pending) return;
    if (location.pathname + location.search === pending) {
      takePostLoginRedirect();
    } else {
      void navigate(pending, { replace: true });
    }
  }, [user, navigate, location.pathname, location.search]);
  return null;
}
