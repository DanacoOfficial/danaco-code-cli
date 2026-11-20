// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: service/accounts (sektor service Danaco Code).
// Odpowiedzialność: moduł obsługuje żądania sterujące dotyczące kont: wykaz kont, przełączenie konta,
//   logowanie oraz wylogowanie. Walidatuje treść żądania, przekazuje je do portu obsługi kont bramy
//   i zwraca jego odpowiedź klientowi bez zmian.
// Zależności: typy `AccountControlRequest` oraz `AccountControlResponse` z modułu sterowania kontami
//   bramy; typ `ControlResult` z modułu sterowania sektora service.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { AccountControlRequest, AccountControlResponse } from "../gateway/account-control.ts";
import type { ControlResult } from "./control.ts";

/**
 * Port obsługi kont bramy. Przyjmuje zwalidowane żądanie sterujące kontem i zwraca obietnicę
 * odpowiedzi bramy.
 */
type AccountsPort = (request: AccountControlRequest) => Promise<AccountControlResponse>;

/** Lista podtypów żądań sterujących obsługiwanych przez moduł kont. */
const ACCOUNT_SUBTYPES: readonly string[] = [
  "accounts_list",
  "account_switch",
  "account_login",
  "account_logout",
];

/**
 * Sprawdza, czy wartość jest łańcuchem znaków albo jest niezdefiniowana.
 *
 * @param value Wartość poddawana sprawdzeniu.
 * @returns Wartość prawda, gdy wartość jest łańcuchem znaków albo jest niezdefiniowana.
 */
function optionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === "string";
}

/**
 * Przekształca treść żądania sterującego na strukturalne żądanie konta albo komunikat błędu.
 *
 * Walidacja obejmuje dopuszczalną metodę logowania oraz typ pól tekstowych, a dla żądań operujących
 * na koncie wymaga niepustego identyfikatora konta.
 *
 * @param body Treść żądania sterującego w postaci rekordu pól.
 * @returns Strukturalne żądanie konta albo łańcuch z komunikatem błędu walidacji.
 */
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

/**
 * Obsługuje żądanie sterujące dotyczące konta i zwraca wynik przeznaczony dla klienta.
 *
 * Wynik portu bramy, również zawierający błąd konta, jest zwracany jako odpowiedź pozytywna, aby
 * klient zawsze otrzymał aktualny stan kont. Brak dostępnego portu skutkuje wynikiem negatywnym z
 * kodem `unsupported_request`, a błąd walidacji treści skutkuje wynikiem negatywnym z komunikatem.
 *
 * @param body Treść żądania sterującego w postaci rekordu pól.
 * @param port Opcjonalny port obsługi kont bramy.
 * @returns Wynik sterowania do przekazania klientowi.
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
