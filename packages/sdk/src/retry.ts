// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/sdk/src/retry.ts
// Responsibility:   moduł wyznacza decyzję o ponowieniu żądania, prowadząc znaczniki użycia pamięci podręcznej tokenu oraz odświeżenia poświadczenia po odpowiedzi o kodzie stanu 401.
// Dependencies:     brak zależności modułowych; moduł operuje wyłącznie na typach standardowych.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Znaczniki przebiegu uwierzytelniania w trakcie ponowień: użycie pamięci podręcznej tokenu i
 * odświeżenie po odpowiedzi 401.
 */
interface AuthFlags {
  usedTokenCache: boolean;
  didRefreshFor401: boolean;
}

/** Rozstrzygnięcie o ponowieniu: czy ponowić żądanie oraz czy unieważnić token. */
interface RetryDecision {
  retry: boolean;
  invalidateToken: boolean;
}

/** Tworzy znaczniki przebiegu uwierzytelniania w stanie początkowym. */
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
