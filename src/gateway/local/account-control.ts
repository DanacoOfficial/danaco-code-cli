// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: gateway/local/account-control (sektor bramy Danaco Code).
// Odpowiedzialność: moduł obsługuje żądania sterujące kontami (lista kont, przełączenie konta,
//   logowanie oraz wylogowanie) dla trybu usługi, zwracając odpowiedzi, których pola są uzgodnione
//   z ekranem kont klienta. Moduł obejmuje również dwuetapowe logowanie OAuth oraz nadawanie nazw
//   nowym kontom.
// Zależności: dostawca tokenu stałego z sektora uwierzytelniania, typy i błąd rejestru kont, procedura
//   walidacji nazwy konta oraz typy przebiegu logowania OAuth i wyniku logowania sektora bramy.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { StaticTokenProvider } from "../../auth/token-provider.ts";
import { AccountError } from "./accounts.ts";
import type { AccountRegistry, AccountView } from "./accounts.ts";
import { validAccountName } from "./account-setup.ts";
import type { LoginResult } from "./account-command.ts";
import type { AuthorizationStart, OAuthLoginFlow } from "./oauth-login.ts";

/** Żądanie sterujące kont. */
type AccountControlRequest =
  | { type: "accounts_list" }
  | { type: "account_switch"; account_id: string }
  | {
      type: "account_login";
      method: "apiKey" | "token" | "oauth";
      account_id?: string;
      label?: string;
      api_key?: string;
      token?: string;
      code?: string;
      state?: string;
    }
  | { type: "account_logout"; account_id: string };

/** Zużycie okien limitu konta (0–1) albo `null`, gdy brak pomiaru. */
interface UsageWindow {
  "5h": number | null;
  "7d": number | null;
}

/** Jedno konto na liście dla klienta. */
interface AccountListEntry {
  id: string;
  label: string;
  kind: "apiKey" | "token";
  source: "oauth" | "token" | "apiKey" | "environment";
  active: boolean;
  token_valid_until: string | null;
  excluded_until: string | null;
  needs_login: boolean;
  status: string;
  inflight: number;
  usage_window: UsageWindow;
}

/** Odpowiedź na żądanie sterujące: powodzenie, komunikat błędu i bieżąca lista kont. */
interface AccountControlResponse {
  ok: boolean;
  error?: { code: string; message: string };
  accounts: AccountListEntry[];
  active: string | null;
  authorization?: AuthorizationStart;
}

/** Zależności obsługi: rejestr, grupa sesji, logowanie OAuth, unieważnienie, odczyt zużycia. */
interface AccountControlContext {
  registry: AccountRegistry;
  group: string;
  login?: (name: string) => Promise<LoginResult>;
  oauth?: OAuthLoginFlow;
  revoke?: (name: string) => Promise<void>;
  usage?: (account: string) => UsageWindow;
  now?: () => number;
}

/** Zwraca termin końca blokady konta w ISO, gdy konto jest zablokowane z terminem. */
function excludedUntil(account: AccountView): string | null {
  const limited = account.exclusions.filter((entry) => entry.until !== null);
  if (limited.length === 0) return null;
  return new Date(Math.max(...limited.map((entry) => entry.until ?? 0)) * 1000).toISOString();
}

/** Zwraca stan konta: available, limited, needs_login, denied albo not_loaded. */
function statusOf(account: AccountView): string {
  if (!account.loaded) return "not_loaded";
  if (account.exclusions.some((entry) => entry.kind === "denied")) return "denied";
  if (account.exclusions.some((entry) => entry.kind === "replace")) return "needs_login";
  return excludedUntil(account) === null ? "available" : "limited";
}

function toEntry(account: AccountView, active: string | undefined, context: AccountControlContext): AccountListEntry {
  const status = statusOf(account);
  return {
    id: account.name,
    label: account.label ?? account.name,
    kind: account.kind === "apiKey" ? "apiKey" : "token",
    source: account.transient ? "environment" : account.kind,
    active: account.name === active,
    token_valid_until: account.tokenExpiresAt === null ? null : new Date(account.tokenExpiresAt).toISOString(),
    excluded_until: excludedUntil(account),
    needs_login: status === "needs_login",
    status,
    inflight: account.inflight,
    usage_window: context.usage?.(account.name) ?? { "5h": null, "7d": null },
  };
}

function respond(
  context: AccountControlContext,
  error?: { code: string; message: string },
  authorization?: AuthorizationStart,
): AccountControlResponse {
  const active = context.registry.activeFor(context.group);
  const accounts = context.registry.view().map((account) => toEntry(account, active, context));
  const base: AccountControlResponse = { ok: error === undefined, accounts, active: active ?? null };
  if (authorization) base.authorization = authorization;
  return error === undefined ? base : { ...base, error };
}

function newAccountName(registry: AccountRegistry, requested: string | undefined): string {
  if (requested !== undefined) return requested;
  const taken = new Set(registry.list().map((entry) => entry.name));
  let index = 1;
  while (taken.has(`account-${index}`)) index += 1;
  return `account-${index}`;
}

/**
 * Logowanie OAuth wymaga dwóch żądań: pierwsze (bez kodu) zwraca adres autoryzacji, drugie
 * (z kodem i stanem) dodaje konto. Konto o nazwie zajętej przez inne konto nie jest nadpisywane
 * przy pierwszym żądaniu, tylko przy udanej wymianie kodu, aby nieudane logowanie nic nie psuło.
 */
async function oauthLogin(
  request: Extract<AccountControlRequest, { type: "account_login" }>,
  context: AccountControlContext,
): Promise<AuthorizationStart | undefined> {
  if (!context.oauth) throw new AccountError("ACCOUNT_LOGIN_UNAVAILABLE", "OAuth login is not configured");
  if (request.code === undefined) {
    const name = newAccountName(context.registry, request.account_id);
    if (!validAccountName(name)) throw new AccountError("ACCOUNT_NAME_INVALID", `invalid account name: ${name}`);
    return context.oauth.begin(name, request.label);
  }
  const done = await context.oauth.complete(request.code, request.state);
  await context.registry.add(
    {
      name: done.name,
      kind: "oauth",
      credentialsPath: done.credentialsPath,
      ...(done.label !== undefined && { label: done.label }),
    },
    done.credential,
  );
  return undefined;
}

/** Dodaje konto z klucza interfejsu API, tokenu stałego albo przez procedurę logowania dostarczoną w kontekście (żądanie bez wartości tokenu). */
async function login(request: Extract<AccountControlRequest, { type: "account_login" }>, context: AccountControlContext): Promise<void> {
  const name = newAccountName(context.registry, request.account_id);
  if (!validAccountName(name)) throw new AccountError("ACCOUNT_NAME_INVALID", `invalid account name: ${name}`);
  const label = request.label !== undefined ? { label: request.label } : {};
  if (request.method === "apiKey") {
    if (!request.api_key) throw new AccountError("ACCOUNT_LOGIN_MISSING_KEY", "api_key is required for the apiKey method");
    await context.registry.add({ name, kind: "apiKey", ...label }, { kind: "apiKey", apiKey: request.api_key });
    return;
  }
  if (request.token) {
    const provider = new StaticTokenProvider(request.token, "token");
    await context.registry.add({ name, kind: "token", ...label }, { kind: "token", provider });
    return;
  }
  if (!context.login) throw new AccountError("ACCOUNT_LOGIN_UNAVAILABLE", "login is not available in this mode");
  const result = await context.login(name);
  await context.registry.add(
    {
      name,
      kind: "oauth",
      ...(request.label !== undefined ? label : result.label !== undefined ? { label: result.label } : {}),
      ...(result.credentialsPath !== undefined && { credentialsPath: result.credentialsPath }),
    },
    result.credential,
  );
}

/**
 * Obsługuje żądanie sterujące kont i zwraca odpowiedź z listą kont. Przełączenie dotyczy
 * następnego żądania grupy; trwająca tura kończy się na poprzednim tokenie.
 */
async function handleAccountControl(request: AccountControlRequest, context: AccountControlContext): Promise<AccountControlResponse> {
  try {
    let authorization: AuthorizationStart | undefined;
    switch (request.type) {
      case "accounts_list":
        break;
      case "account_switch":
        await context.registry.switchTo(context.group, request.account_id);
        break;
      case "account_login":
        if (request.method === "oauth") authorization = await oauthLogin(request, context);
        else await login(request, context);
        break;
      case "account_logout":
        if (context.registry.isTransient(request.account_id))
          throw new AccountError("ACCOUNT_TRANSIENT", "the environment account cannot be logged out");
        if (!context.registry.list().some((entry) => entry.name === request.account_id))
          throw new AccountError("ACCOUNT_UNKNOWN", `unknown account: ${request.account_id}`);
        if (context.revoke) await context.revoke(request.account_id);
        await context.registry.remove(request.account_id);
        break;
    }
    return respond(context, undefined, authorization);
  } catch (error) {
    if (error instanceof AccountError) return respond(context, { code: error.code, message: error.message });
    return respond(context, { code: "ACCOUNT_CONTROL_FAILED", message: (error as Error).message });
  }
}

export { handleAccountControl };
export type { AccountControlContext, AccountControlRequest, AccountControlResponse, AccountListEntry, UsageWindow };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
