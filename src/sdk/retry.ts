// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł decyzji o ponowieniu. Odpowiada za regułę jednorazowego odświeżenia tokenu po 401,
// nadrzędny nagłówek x-should-retry oraz kody 408, 409, 429 i 5xx.

// --- Znaczniki uwierzytelnienia jednego żądania i wynik decyzji ---
/**
 * Znaczniki jednego żądania, wspólne dla wszystkich jego prób: czy użyto tokenu z pamięci
 * podręcznej i czy wykonano już odświeżenie po 401.
 */
interface AuthFlags {
  usedTokenCache: boolean;
  didRefreshFor401: boolean;
}

/** Wynik decyzji: czy ponowić i czy unieważnić zapamiętany token przed ponowieniem. */
interface RetryDecision {
  retry: boolean;
  invalidateToken: boolean;
}

// --- Decyzja o ponowieniu dla odpowiedzi ---
/** Tworzy znaczniki dla nowego żądania: oba wyłączone. */
function newAuthFlags(): AuthFlags {
  return { usedTokenCache: false, didRefreshFor401: false };
}

/**
 * Decyduje o ponowieniu. Pierwsza odpowiedź 401 przy tokenie z pamięci podręcznej ustawia
 * znacznik odświeżenia i każe unieważnić token (ten wariant wyprzedza nagłówek). Nagłówek
 * `x-should-retry` o wartości dokładnie `true` albo `false` rozstrzyga; inne wartości są
 * pomijane. W pozostałych przypadkach ponawiane są kody 408, 409, 429 i od 500 wzwyż.
 */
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
