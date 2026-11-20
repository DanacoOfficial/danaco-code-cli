// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: accounts-guard (sektor guardów hooków Danaco Code).
// Odpowiedzialność: moduł wczytuje listy kont z pliku `accounts.conf`, który jest jedynym
//   źródłem nazw kont wykorzystywanych przez guardy. Brak pliku albo jego uszkodzenie skutkuje
//   pustymi listami oraz jednym wierszem na standardowym wyjściu błędów, dzięki czemu usterka
//   konfiguracji nigdy nie prowadzi do odblokowania dostępu.
// Zależności: moduł konfiguracji zmiennych środowiskowych, moduły formatowania zgodnego z
//   Pythonem oraz interfejs dostępu do systemu plików ze wspólnej warstwy guardów.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { defineGroup, readGroup } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import { pythonSplit, pythonSplitLines, pythonStrip } from "../python-format.ts";
import { configPath } from "./host-slots.ts";
import { isServerProfile } from "../../../config/profile.ts";
import type { GuardSystem } from "./secrets-guard.ts";

/** Położenie pliku kont względem katalogu konfiguracji guardów (serwera albo produktu). */
const ACCOUNTS_RELATIVE_PATH = "guards/accounts.conf";

const GUARD_ACCOUNTS = defineGroup("GUARD", {
  ACCOUNTS: { kind: "optional" },
});

/** Zmienna DANACO_ACCOUNTS_FILE wskazuje plik kont guardów; ma pierwszeństwo przed DANACO_GUARD_ACCOUNTS. */
const ACCOUNTS_FILE_GROUP = defineGroup("ACCOUNTS", {
  FILE: { kind: "optional" },
});

const KEYS = ["zawsze_odblokowane", "dostep_do_komputera", "grupy_tozsamosci", "konto_ssh_hasla"] as const;

type AccountKey = (typeof KEYS)[number];

type AccountLists = Record<AccountKey, readonly string[]>;

// Opisy błędów systemowych w brzmieniu `strerror` Pythona, bo trafiają dosłownie do komunikatu.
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

interface AccountsDeps {
  env: EnvSource;
  system: Pick<GuardSystem, "readText">;
  stderr: (line: string) => void;
  defaultFile?: string;
}

// Odpowiednik `RuntimeError` Pythona, zgłaszany, gdy plik kont nie zawiera żądanego wpisu.
class RuntimeError extends Error {
  override name = "RuntimeError";
}

function accountsFilePath(deps: AccountsDeps): string {
  return (
    readGroup(ACCOUNTS_FILE_GROUP, deps.env).FILE ||
    readGroup(GUARD_ACCOUNTS, deps.env).ACCOUNTS ||
    deps.defaultFile ||
    configPath(ACCOUNTS_RELATIVE_PATH, deps.env)
  );
}

function strerror(error: unknown): string {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  if (typeof code === "string" && STRERROR[code]) return STRERROR[code];
  return error instanceof Error ? error.message : String(error);
}

function emptyLists(): AccountLists {
  return { zawsze_odblokowane: [], dostep_do_komputera: [], grupy_tozsamosci: [], konto_ssh_hasla: [] };
}

function loadAccounts(deps: AccountsDeps, path?: string): AccountLists {
  const file = path || accountsFilePath(deps);
  // Pusta ścieżka oznacza brak infrastruktury serwera: listy są puste bez komunikatu o błędzie.
  if (file === "") return emptyLists();
  let lines: string[];
  try {
    lines = pythonSplitLines(deps.system.readText(file));
  } catch (error) {
    // Poza profilem `server` brak pliku kont jest stanem zwykłym i nie wymaga komunikatu.
    const missing = (error as { code?: unknown } | null)?.code === "ENOENT";
    if (!(missing && !isServerProfile({ env: deps.env }))) {
      deps.stderr(`[danaco-guard] brak konfiguracji kont guardów (${file}: ${strerror(error)}); listy puste`);
    }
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

function listValue(key: AccountKey, deps: AccountsDeps): readonly string[] {
  return loadAccounts(deps)[key];
}

function alwaysUnlocked(account: string, deps: AccountsDeps): boolean {
  return listValue("zawsze_odblokowane", deps).includes(account);
}

function computerAccess(deps: AccountsDeps): readonly string[] {
  return listValue("dostep_do_komputera", deps);
}

function identityGroups(deps: AccountsDeps): readonly string[] {
  return listValue("grupy_tozsamosci", deps);
}

function sshPasswordAccount(deps: AccountsDeps): string {
  const accounts = listValue("konto_ssh_hasla", deps);
  if (accounts.length === 0) throw new RuntimeError("guards/accounts.conf: brak wpisu konto_ssh_hasla");
  return accounts[0] ?? "";
}

interface GuardAccountsPort {
  alwaysUnlocked(account: string): boolean;
  computerAccess(): readonly string[];
  sshPasswordAccount(): string;
  identityGroups(): readonly string[];
}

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
  ACCOUNTS_RELATIVE_PATH,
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
