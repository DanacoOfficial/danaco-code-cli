// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł kont w decyzjach guardów (grupa GUARD). Odpowiada za odczyt pliku `accounts.conf`, jedynego
// miejsca z nazwami kont: konta zawsze odblokowane, konta z dostępem do komputera, grupy tożsamości
// i konto ssh programu hasła. Brak albo uszkodzenie pliku daje listy puste i jeden wiersz na
// wyjściu
// błędów, więc usterka konfiguracji nigdy nie otwiera drogi. Port `guards/accounts_guard.py`
// serwera.

import { defineGroup, readGroup } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import { pythonSplit, pythonSplitLines, pythonStrip } from "../python-format.ts";
import type { GuardSystem } from "./secrets-guard.ts";

// --- Położenie pliku i klucze ---
/** Domyślny plik kont guardów: `accounts.conf` w katalogu guardów serwera. */
const DEFAULT_ACCOUNTS_FILE = "/danaco-nexus/danaco-config/danaco-server-config/guards/accounts.conf";

/** Grupa zmiennych GUARD: `DANACO_GUARD_ACCOUNTS` wskazuje inny plik kont (testy). */
const GUARD_ACCOUNTS = defineGroup("GUARD", {
  ACCOUNTS: { kind: "optional" },
});

/** Klucze pliku kont w kolejności zapisu. */
const KEYS = ["zawsze_odblokowane", "dostep_do_komputera", "grupy_tozsamosci", "konto_ssh_hasla"] as const;

/** Klucz pliku kont. */
type AccountKey = (typeof KEYS)[number];

/** Listy nazw według klucza pliku kont. */
type AccountLists = Record<AccountKey, readonly string[]>;

/** Opisy błędów systemowych w postaci `strerror` Pythona. */
const STRERROR: Readonly<Record<string, string>> = {
  ENOENT: "No such file or directory",
  EACCES: "Permission denied",
  EPERM: "Operation not permitted",
  EISDIR: "Is a directory",
  ENOTDIR: "Not a directory",
  ELOOP: "Too many levels of symbolic links",
  ENAMETOOLONG: "File name too long",
  EIO: "Input/output error",
};

/** Zależności odczytu kont: środowisko, odczyt pliku i wyjście błędów. */
interface AccountsDeps {
  env: EnvSource;
  system: Pick<GuardSystem, "readText">;
  stderr: (line: string) => void;
  defaultFile?: string;
}

/** Błąd użycia odpowiadający `RuntimeError` Pythona (brak wpisu w pliku kont). */
class RuntimeError extends Error {
  override name = "RuntimeError";
}

// --- Odczyt pliku ---
/** Zwraca ścieżkę pliku kont: zmienna `DANACO_GUARD_ACCOUNTS` albo plik domyślny. */
function accountsFilePath(deps: AccountsDeps): string {
  return readGroup(GUARD_ACCOUNTS, deps.env).ACCOUNTS || deps.defaultFile || DEFAULT_ACCOUNTS_FILE;
}

/** Zwraca opis błędu odczytu jak `OSError.strerror`. */
function strerror(error: unknown): string {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  if (typeof code === "string" && STRERROR[code]) return STRERROR[code];
  return error instanceof Error ? error.message : String(error);
}

/** Zwraca puste listy wszystkich kluczy. */
function emptyLists(): AccountLists {
  return { zawsze_odblokowane: [], dostep_do_komputera: [], grupy_tozsamosci: [], konto_ssh_hasla: [] };
}

/** Wczytuje listy kont; nieznane klucze są pomijane, a powtórzony klucz dopisuje wartości. */
function loadAccounts(deps: AccountsDeps, path?: string): AccountLists {
  const file = path || accountsFilePath(deps);
  let lines: string[];
  try {
    lines = pythonSplitLines(deps.system.readText(file));
  } catch (error) {
    deps.stderr(`[danaco-guard] brak konfiguracji kont guardów (${file}: ${strerror(error)}); listy puste`);
    return emptyLists();
  }
  const result: Record<AccountKey, string[]> = {
    zawsze_odblokowane: [], dostep_do_komputera: [], grupy_tozsamosci: [], konto_ssh_hasla: [],
  };
  for (const line of lines) {
    const text = pythonStrip(line.split("#")[0] ?? "");
    if (!text || !text.includes(":")) continue;
    const colon = text.indexOf(":");
    const key = pythonStrip(text.slice(0, colon));
    if (!(KEYS as readonly string[]).includes(key)) continue;
    const values = pythonSplit(text.slice(colon + 1).replaceAll(",", " "))
      .map((word) => pythonStrip(word))
      .filter((word) => word);
    result[key as AccountKey].push(...values);
  }
  return result;
}

// --- Listy według zastosowania ---
/** Zwraca listę nazw jednego klucza. */
function listValue(key: AccountKey, deps: AccountsDeps): readonly string[] {
  return loadAccounts(deps)[key];
}

/** Czy konto jest zawsze odblokowane. */
function alwaysUnlocked(account: string, deps: AccountsDeps): boolean {
  return listValue("zawsze_odblokowane", deps).includes(account);
}

/** Zwraca konta z dostępem do komputera Danaco Official. */
function computerAccess(deps: AccountsDeps): readonly string[] {
  return listValue("dostep_do_komputera", deps);
}

/** Zwraca grupy tożsamości. */
function identityGroups(deps: AccountsDeps): readonly string[] {
  return listValue("grupy_tozsamosci", deps);
}

/** Zwraca konto ssh programu hasła; brak wpisu zgłasza błąd użycia. */
function sshPasswordAccount(deps: AccountsDeps): string {
  const accounts = listValue("konto_ssh_hasla", deps);
  if (accounts.length === 0) throw new RuntimeError("guards/accounts.conf: brak wpisu konto_ssh_hasla");
  return accounts[0] ?? "";
}

/** Listy kont jako funkcje bez argumentów, w kształcie oczekiwanym przez guard narzędzi. */
interface GuardAccountsPort {
  alwaysUnlocked(account: string): boolean;
  computerAccess(): readonly string[];
  sshPasswordAccount(): string;
  identityGroups(): readonly string[];
}

/** Wiąże funkcje kont z zależnościami (każde wywołanie czyta plik od nowa, jak na serwerze). */
function bindAccounts(deps: AccountsDeps): GuardAccountsPort {
  return {
    alwaysUnlocked: (account) => alwaysUnlocked(account, deps),
    computerAccess: () => computerAccess(deps),
    sshPasswordAccount: () => sshPasswordAccount(deps),
    identityGroups: () => identityGroups(deps),
  };
}

export {
  RuntimeError,
  DEFAULT_ACCOUNTS_FILE,
  GUARD_ACCOUNTS,
  KEYS,
  accountsFilePath,
  loadAccounts,
  listValue,
  alwaysUnlocked,
  computerAccess,
  identityGroups,
  sshPasswordAccount,
  bindAccounts,
};
export type { AccountKey, AccountLists, AccountsDeps, GuardAccountsPort };
