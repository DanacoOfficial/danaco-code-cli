// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

interface AuthFlags {
  usedTokenCache: boolean;
  didRefreshFor401: boolean;
}

interface RetryDecision {
  retry: boolean;
  invalidateToken: boolean;
}

function newAuthFlags(): AuthFlags {
  return { usedTokenCache: false, didRefreshFor401: false };
}

/** Pierwszy 401 przy tokenie z pamięci podręcznej wyprzedza nagłówek `x-should-retry`. */
function shouldRetry(status: number, headers: Headers, flags: AuthFlags): RetryDecision {
  if (status === 401 && flags.usedTokenCache && !flags.didRefreshFor401) {
    flags.didRefreshFor401 = true;
    return { retry: true, invalidateToken: true };
  }
  const hint = headers.get("x-should-retry");
  if (hint === "true") return { retry: true, invalidateToken: false };
  if (hint === "false") return { retry: false, invalidateToken: false };
  if (status === 408 || status === 409 || status === 429 || status >= 500) return { retry: true, invalidateToken: false };
  return { retry: false, invalidateToken: false };
}

export type { AuthFlags, RetryDecision };
export { newAuthFlags, shouldRetry };
