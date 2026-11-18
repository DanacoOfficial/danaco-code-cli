// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Żądania kont trybu usługi (rozszerzenie względem pierwowzoru): sprawdzenie pól i przekazanie do
// obsługi kont bramy, której odpowiedź trafia do klienta bez zmian.

import type { AccountControlRequest, AccountControlResponse } from "../gateway/account-control.ts";
import type { ControlResult } from "./control.ts";

/** Obsługa kont bramy dla grupy sesji silnika. */
type AccountsPort = (request: AccountControlRequest) => Promise<AccountControlResponse>;

const ACCOUNT_SUBTYPES: readonly string[] = [
  "accounts_list",
  "account_switch",
  "account_login",
  "account_logout",
];

/** Pole opcjonalne musi być napisem albo go nie ma. */
function optionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === "string";
}

/** Zwraca żądanie bramy albo opis pierwszego błędnego pola. */
function toRequest(body: Record<string, unknown>): AccountControlRequest | string {
  const subtype = String(body.subtype);
  const id = body.account_id;
  if (subtype === "accounts_list") return { type: "accounts_list" };
  if (subtype === "account_login") {
    if (body.method !== "apiKey" && body.method !== "token") {
      return 'account_login: method must be "apiKey" or "token"';
    }
    const fields = ["account_id", "label", "api_key", "token"] as const;
    const wrong = fields.find((name) => !optionalString(body[name]));
    if (wrong) return `account_login: ${wrong} must be a string`;
    const request: Record<string, unknown> = { type: "account_login", method: body.method };
    for (const name of fields) if (body[name] !== undefined) request[name] = body[name];
    return request as AccountControlRequest;
  }
  if (typeof id !== "string" || id === "") {
    return `${subtype}: account_id must be a non-empty string`;
  }
  return subtype === "account_switch"
    ? { type: "account_switch", account_id: id }
    : { type: "account_logout", account_id: id };
}

/**
 * Wynik bramy (także `ok: false` z błędem konta) idzie w odpowiedzi pozytywnej, żeby klient zawsze
 * dostał aktualną listę kont; odpowiedź odmowna oznacza tylko błędne pola albo brak obsługi kont.
 */
async function handleAccountRequest(
  body: Record<string, unknown>,
  port: AccountsPort | undefined,
): Promise<ControlResult> {
  if (!port) {
    const error = `Unsupported control request subtype: ${String(body.subtype)}`;
    return { ok: false, error, code: "unsupported_request" };
  }
  const request = toRequest(body);
  if (typeof request === "string") return { ok: false, error: request };
  const response = await port(request);
  return { ok: true, response: response as unknown as Record<string, unknown> };
}

export { ACCOUNT_SUBTYPES, handleAccountRequest };
export type { AccountsPort };
