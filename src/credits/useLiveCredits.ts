import { getCreditBalance, useQuery } from "wasp/client/operations"

/**
 * The signed-in user's current credit balance, read live from the server
 * instead of the cached `useAuth()` user. Pass `fallback` (usually
 * `user.credits`) for the first render.
 */
export function useLiveCredits(enabled: boolean, fallback = 0): number {
  const { data } = useQuery(getCreditBalance, undefined, {
    enabled,
    refetchInterval: 15000,
    refetchOnWindowFocus: true,
  })
  return data?.credits ?? fallback
}
