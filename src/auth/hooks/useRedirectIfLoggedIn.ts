import { useEffect } from "react";
import { useNavigate } from "react-router";
import { useAuth } from "wasp/client/auth";
import { peekPostLoginRedirect } from "../postLoginRedirect";

export function useRedirectIfLoggedIn(redirectTo = "/demo-app") {
  const { data: user } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (user) {
      navigate(peekPostLoginRedirect() ?? redirectTo);
    }
  }, [user, navigate, redirectTo]);
}
