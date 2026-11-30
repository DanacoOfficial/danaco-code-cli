// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: gateway-access (sektor SDK Danaco Code).
// Odpowiedzialność: moduł tłumaczy odmowy dostępu zwracane przez bramę zdalną na jawne błędy Code CLI
//   z czytelnym komunikatem dla użytkownika: 401 (klucz dostępu nieznany albo unieważniony), 402
//   (wyczerpany wykupiony limit, z powodem z treści odpowiedzi) oraz 403 (konto zablokowane). Odmowy te
//   nie są ponawiane, bo ponowienie z tym samym kluczem daje ten sam wynik.
// Zależności: klasa bazowa błędu API z modułu errors.

import { ApiError, AuthenticationError, PermissionDeniedError } from "./errors.ts";

/** Jawne kody błędów Code CLI dla odmów dostępu zwracanych przez bramę. */
type GatewayAccessCode = "GATEWAY_ACCESS_KEY_REJECTED" | "GATEWAY_QUOTA_EXHAUSTED" | "GATEWAY_ACCOUNT_BLOCKED";

/** Statusy odpowiedzi bramy będące odmową dostępu konta. */
const GATEWAY_ACCESS_STATUSES: readonly number[] = [401, 402, 403];

/** Najdłuższy powód z treści odpowiedzi włączany do komunikatu, w znakach. */
const MAX_REASON_LENGTH = 300;

/** Podstawia komunikat błędu API na czytelny komunikat dla użytkownika i zapisuje powód z treści odpowiedzi. */
function applyMessage(error: ApiError, name: string, message: string): void {
  error.name = name;
  Object.defineProperty(error, "message", { value: message, enumerable: false, writable: true, configurable: true });
}

/** Do błędu trafia tylko oczyszczony powód, nie surowa treść odpowiedzi. */
function sanitizedBody(reason: string | null): unknown {
  return reason === null ? undefined : { reason };
}

/** Odmowa 401: klucz dostępu nieznany albo unieważniony; należy do hierarchii błędów uwierzytelnienia. */
class GatewayKeyRejectedError extends AuthenticationError {
  readonly reason: string | null;
  constructor(message: string, reason: string | null, headers: Headers | undefined) {
    super(401, sanitizedBody(reason), headers, false, message, undefined, "GATEWAY_ACCESS_KEY_REJECTED");
    applyMessage(this, "GatewayKeyRejectedError", message);
    this.reason = reason;
  }
}

/** Odmowa 402: wyczerpany wykupiony limit konta; pole `reason` niesie powód z treści odpowiedzi. */
class GatewayQuotaExhaustedError extends ApiError {
  readonly reason: string | null;
  constructor(message: string, reason: string | null, headers: Headers | undefined) {
    super(402, sanitizedBody(reason), headers, false, message, undefined, "GATEWAY_QUOTA_EXHAUSTED");
    applyMessage(this, "GatewayQuotaExhaustedError", message);
    this.reason = reason;
  }
}

/** Odmowa 403: konto zablokowane; należy do hierarchii błędów odmowy uprawnienia. */
class GatewayAccountBlockedError extends PermissionDeniedError {
  readonly reason: string | null;
  constructor(message: string, reason: string | null, headers: Headers | undefined) {
    super(403, sanitizedBody(reason), headers, false, message, undefined, "GATEWAY_ACCOUNT_BLOCKED");
    applyMessage(this, "GatewayAccountBlockedError", message);
    this.reason = reason;
  }
}

/** Błąd odmowy dostępu konta Danaco przez bramę. */
type GatewayAccessError = GatewayKeyRejectedError | GatewayQuotaExhaustedError | GatewayAccountBlockedError;

/** Zwraca prawdę, gdy błąd jest odmową dostępu konta przez bramę (401, 402 albo 403). */
function isGatewayAccessError(error: unknown): error is GatewayAccessError {
  return error instanceof GatewayKeyRejectedError || error instanceof GatewayQuotaExhaustedError || error instanceof GatewayAccountBlockedError;
}

/** Zwraca prawdę dla statusu będącego odmową dostępu konta przez bramę. */
function isGatewayAccessStatus(status: number): boolean {
  return GATEWAY_ACCESS_STATUSES.includes(status);
}

/**
 * Wyciąga powód odmowy z treści odpowiedzi: pole `error.message`, `reason` albo `message`, albo treść
 * tekstowa. Powód jest przycinany, a jawna wartość klucza zastępowana maską, aby komunikat nie zawierał klucza.
 */
function reasonFrom(body: unknown, secret: string | undefined): string | null {
  let text: string | undefined;
  if (typeof body === "string") text = body;
  else if (body && typeof body === "object") {
    const record = body as { error?: { message?: unknown }; reason?: unknown; message?: unknown };
    for (const candidate of [record.error?.message, record.reason, record.message]) {
      if (typeof candidate === "string" && candidate.trim() !== "") {
        text = candidate;
        break;
      }
    }
  }
  if (text === undefined) return null;
  let cleaned = text.replace(/\s+/g, " ").trim();
  if (secret) cleaned = cleaned.split(secret).join("[redacted]");
  if (cleaned === "") return null;
  return cleaned.length > MAX_REASON_LENGTH ? cleaned.slice(0, MAX_REASON_LENGTH) + "…" : cleaned;
}

/** Zwraca końcówkę zdania: dwukropek z powodem i kropką albo samą kropkę, gdy powodu brak. */
function sentenceTail(reason: string | null): string {
  return reason === null ? "." : `: ${reason.replace(/[.\s]+$/, "")}.`;
}

/**
 * Buduje błąd odmowy dostępu konta na podstawie statusu odpowiedzi bramy.
 *
 * @param status Status odpowiedzi: 401, 402 albo 403.
 * @param body Treść odpowiedzi po próbie odczytu jako JSON.
 * @param headers Nagłówki odpowiedzi.
 * @param secret Klucz dostępu wysłany w żądaniu; usuwany z powodu, gdyby brama go zwróciła.
 * @returns Błąd o kodzie GATEWAY_ACCESS_KEY_REJECTED, GATEWAY_QUOTA_EXHAUSTED albo GATEWAY_ACCOUNT_BLOCKED.
 */
function gatewayAccessError(status: number, body: unknown, headers: Headers | undefined, secret?: string): GatewayAccessError {
  const reason = reasonFrom(body, secret);
  if (status === 401)
    return new GatewayKeyRejectedError(
      "The Danaco gateway rejected the access key: it is unknown or has been revoked. Issue a new access key for the account and store it with `danaco-code access-key set` or set DANACO_ACCESS_KEY.",
      reason,
      headers,
    );
  if (status === 402)
    return new GatewayQuotaExhaustedError(
      `The purchased usage limit of the Danaco account is exhausted${sentenceTail(reason)} Access returns after the limit is topped up; no new access key is needed.`,
      reason,
      headers,
    );
  return new GatewayAccountBlockedError(`The Danaco account is blocked${sentenceTail(reason)} Contact the administrator of the account.`, reason, headers);
}

export type { GatewayAccessCode, GatewayAccessError };
export {
  GatewayKeyRejectedError,
  GatewayQuotaExhaustedError,
  GatewayAccountBlockedError,
  isGatewayAccessError,
  gatewayAccessError,
  isGatewayAccessStatus,
  GATEWAY_ACCESS_STATUSES,
};

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
