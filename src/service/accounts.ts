// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł żądań kont trybu usługi: rozszerzenie względem pierwowzoru. Odpowiada za kształt kont
// widziany przez klienta okienkowego, za sprawdzenie żądań `accounts_list`, `account_switch`,
// `account_login` i `account_logout` oraz za przełożenie widoku rejestru kont bramy (sektor 2)
// na wiersze listy kont.

import type { AccountRegistry, AccountView } from "../gateway/accounts.ts";
import type { ControlResult } from "./control.ts";

// --- Kształt konta w protokole ---
/** Rodzaj konta widziany przez klienta: klucz API albo token. */
type AccountKindWire = "apiKey" | "token";

/** Konto w odpowiedzi `accounts_list`. */
interface AccountRow {
  id: string;
  label: string;
  kind: AccountKindWire;
  active: boolean;
  token_valid_until: string;
  excluded_until: string;
  usage_window: string;
}

/** Operacje na kontach udostępniane pętli usługi. */
interface AccountsPort {
  list(): AccountRow[] | Promise<AccountRow[]>;
  switchTo(id: string): Promise<void>;
  login(method: AccountKindWire, id: string | undefined): Promise<void>;
  logout(id: string): Promise<void>;
}

// --- Przełożenie widoku rejestru ---
/** Zamienia czas w milisekundach na napis ISO 8601; brak czasu daje napis pusty. */
function isoOrEmpty(time: number | null | undefined): string {
  return typeof time === "number" && Number.isFinite(time) ? new Date(time).toISOString() : "";
}

/**
 * Przekłada widok konta z rejestru bramy na wiersz listy. Konto OAuth jest dla klienta tokenem;
 * aktywność oznacza przypisanie do grupy sesji; wykluczenie bierze najpóźniejszy koniec, a okno
 * zużycia — okno tego wykluczenia.
 */
function accountRow(view: AccountView, group: string): AccountRow {
  const latest = view.exclusions
    .filter((exclusion) => exclusion.until !== null)
    .sort((left, right) => (right.until ?? 0) - (left.until ?? 0))[0];
  return {
    id: view.name,
    label: view.label ?? view.name,
    kind: view.kind === "apiKey" ? "apiKey" : "token",
    active: view.activeIn.includes(group),
    token_valid_until: isoOrEmpty(view.tokenExpiresAt),
    excluded_until: isoOrEmpty(latest?.until),
    usage_window: latest?.window ?? "",
  };
}

// --- Adapter rejestru kont bramy ---
/** Logowanie nowego konta wybraną metodą; zwraca nazwę dodanego konta. */
type AccountLogin = (method: AccountKindWire, id: string | undefined) => Promise<string>;

/**
 * Tworzy port kont nad rejestrem kont bramy dla grupy sesji. Wylogowanie konta ze środowiska i
 * konta nieznanego kończy się błędem z komunikatem rejestru; logowanie bez funkcji logowania jest
 * niedostępne w tym trybie.
 */
function accountsFromRegistry(
  registry: AccountRegistry,
  group: string,
  login?: AccountLogin,
): AccountsPort {
  return {
    list: () => registry.view().map((view) => accountRow(view, group)),
    switchTo: (id) => registry.switchTo(group, id),
    async login(method, id) {
      if (!login) throw new Error("Login is not available in this mode.");
      await login(method, id);
    },
    async logout(id) {
      if (registry.isTransient(id)) {
        throw new Error(`Account ${id} comes from the environment and cannot be logged out.`);
      }
      if (!registry.list().some((entry) => entry.name === id)) {
        throw new Error(`unknown account: ${id}`);
      }
      await registry.remove(id);
    },
  };
}

// --- Obsługa żądań ---
/** Podtypy żądań kont obsługiwane przez pętlę usługi. */
const ACCOUNT_SUBTYPES: readonly string[] = [
  "accounts_list",
  "account_switch",
  "account_login",
  "account_logout",
];

/** Zwraca opis błędu jako tekst. */
function describe(failure: unknown): string {
  return failure instanceof Error ? failure.message : `${failure}`;
}

/** Wykonuje operację na koncie i zamienia jej wynik albo błąd na odpowiedź sterującą. */
async function attempt(subtype: string, action: () => Promise<void>): Promise<ControlResult> {
  try {
    await action();
    return { ok: true };
  } catch (failure) {
    return { ok: false, error: `${subtype}: ${describe(failure)}` };
  }
}

/**
 * Obsługuje żądanie kont. Bez portu kont żądanie jest nieobsługiwane; brak identyfikatora konta
 * albo nieznana metoda logowania kończą się odmową z opisem pola.
 */
async function handleAccountRequest(
  body: Record<string, unknown>,
  port: AccountsPort | undefined,
): Promise<ControlResult> {
  const subtype = String(body.subtype);
  if (!port) {
    const error = `Unsupported control request subtype: ${subtype}`;
    return { ok: false, error, code: "unsupported_request" };
  }
  const given = body.account_id;
  const id = typeof given === "string" && given !== "" ? given : undefined;
  if (subtype === "accounts_list") return { ok: true, response: { accounts: await port.list() } };
  if (subtype === "account_login") {
    if (body.method !== "apiKey" && body.method !== "token") {
      return { ok: false, error: 'account_login: method must be "apiKey" or "token"' };
    }
    const method = body.method;
    return attempt(subtype, () => port.login(method, id));
  }
  if (!id) return { ok: false, error: `${subtype}: account_id must be a non-empty string` };
  if (subtype === "account_switch") return attempt(subtype, () => port.switchTo(id));
  return attempt(subtype, () => port.logout(id));
}

export { ACCOUNT_SUBTYPES, accountRow, accountsFromRegistry, handleAccountRequest };
export type { AccountKindWire, AccountRow, AccountsPort, AccountLogin };
