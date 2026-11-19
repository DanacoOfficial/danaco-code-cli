// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Żądania kont są rozszerzeniem względem pierwowzoru; odpowiedź obsługi kont bramy trafia do
// klienta bez zmian.

import type { AccountControlRequest, AccountControlResponse } from "../gateway/account-control.ts";
import type { ControlResult } from "./control.ts";

type AccountsPort = (request: AccountControlRequest) => Promise<AccountControlResponse>;

const ACCOUNT_SUBTYPES: readonly string[] = [
  "accounts_list",
  "account_switch",
  "account_login",
  "account_logout",
];

function optionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === "string";
}

function toRequest(body: Record<string, unknown>): AccountControlRequest | string {
  const subtype = String(body.subtype);
  const id = body.account_id;
  if (subtype === "accounts_list") return { type: "accounts_list" };
  if (subtype === "account_login") {
    if (body.method !== "apiKey" && body.method !== "token" && body.method !== "oauth") {
      return 'account_login: method must be "apiKey", "token" or "oauth"';
    }
    const fields = ["account_id", "label", "api_key", "token", "code", "state"] as const;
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

// Wynik bramy, także z błędem konta, jest zwracany jako odpowiedź pozytywna, aby klient zawsze
// otrzymał aktualną listę kont.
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
