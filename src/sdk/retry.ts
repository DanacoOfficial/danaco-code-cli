// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł decyzji o ponowieniu. Odpowiada za regułę jednorazowego odświeżenia tokenu po 401,
// nadrzędny nagłówek x-should-retry oraz kody 408, 409, 429 i 5xx.
// --- Znaczniki uwierzytelnienia jednego żądania i wynik decyzji ---

interface AuthFlags {
  usedTokenCache: boolean;
  didRefreshFor401: boolean;
}

interface RetryDecision {
  retry: boolean;
  invalidateToken: boolean;
}

// --- Decyzja o ponowieniu dla odpowiedzi ---
function newAuthFlags(): AuthFlags {
  return { usedTokenCache: false, didRefreshFor401: false };
}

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
