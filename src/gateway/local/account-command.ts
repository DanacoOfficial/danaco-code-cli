// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: gateway/local/account-command (sektor bramy Danaco Code).
// Odpowiedzialność: moduł obsługuje polecenie `/account`, realizując operacje na rejestrze kont —
//   wypisanie listy kont, przełączenie konta aktywnego, zalogowanie oraz wylogowanie — i zwracając
//   wynik w postaci tekstowej dla terminala oraz w postaci modelu widoku dla klienta okienkowego.
// Zależności: konstruktory modelu widoku z sektora widoku, typy i błąd rejestru kont oraz procedura
//   walidacji nazwy konta z modułu konfiguracji kont.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { keyValue, markdown, panel, table, viewModel } from "../../view/index.ts";
import type { TableCell, ViewModel } from "../../view/index.ts";
import { AccountError } from "./accounts.ts";
import type { AccountCredential, AccountRegistry, AccountView } from "./accounts.ts";
import { validAccountName } from "./account-setup.ts";

/** Rozpoznana operacja komendy. */
type AccountAction =
  | { kind: "list" }
  | { kind: "switch"; name: string }
  | { kind: "login"; name: string }
  | { kind: "logout"; name: string }
  | { kind: "invalid"; message: string };

/** Wynik logowania konta: poświadczenie i opcjonalna ścieżka jego magazynu. */
interface LoginResult {
  credential: AccountCredential;
  credentialsPath?: string;
  label?: string;
}

/** Zależności komendy: rejestr, grupa sesji oraz opcjonalne logowanie i unieważnienie. */
interface AccountCommandContext {
  registry: AccountRegistry;
  group: string;
  login?: (name: string) => Promise<LoginResult>;
  revoke?: (name: string) => Promise<void>;
  now?: () => number;
}

/** Wynik komendy: powodzenie, tekst dla terminala, model widoku i bieżący widok kont. */
interface AccountCommandResult {
  ok: boolean;
  action: AccountAction["kind"];
  text: string;
  view: ViewModel;
  accounts: AccountView[];
}

/** Tekst pomocy komendy. */
const USAGE = "usage: /account list | switch <name> | login <name> | logout <name>";

/**
 * Rozpoznaje operację polecenia `/account` na podstawie przekazanych argumentów. Procedura ustala
 * czasownik oraz opcjonalną nazwę konta, sprawdza liczbę argumentów i poprawność nazwy, a dla
 * nierozpoznanych albo niekompletnych wywołań zwraca operację `invalid` z komunikatem pomocy.
 *
 * @param args Argumenty polecenia w postaci łańcucha znaków albo listy tokenów.
 * @returns Rozpoznana operacja polecenia opisana typem `AccountAction`.
 */
function parseAccountArgs(args: string | readonly string[]): AccountAction {
  const parts = (typeof args === "string" ? args.trim().split(/\s+/) : [...args]).filter((part) => part.length > 0);
  const [verb = "list", name, extra] = parts;
  if (extra !== undefined) return { kind: "invalid", message: USAGE };
  if (verb === "list") return name === undefined ? { kind: "list" } : { kind: "invalid", message: USAGE };
  if (verb !== "switch" && verb !== "login" && verb !== "logout") return { kind: "invalid", message: USAGE };
  if (name === undefined) return { kind: "invalid", message: USAGE };
  if (!validAccountName(name)) return { kind: "invalid", message: `invalid account name: ${name}` };
  return { kind: verb, name };
}

/**
 * Ustala tekstowy opis stanu konta na podstawie jego dostępności oraz blokad. Konto niezaładowane
 * jest opisywane odpowiednim stanem, konto z blokadą bezterminową jako odrzucone albo wymagające
 * ponownego logowania, a konto z blokadą terminową jako ograniczone do wskazanego momentu; w
 * pozostałych przypadkach konto jest dostępne.
 *
 * @param account Widok konta zawierający informacje o jego dostępności i blokadach.
 * @returns Tekstowy opis stanu konta.
 */
function accountStatus(account: AccountView): string {
  if (!account.loaded) return "not loaded";
  const permanent = account.exclusions.find((entry) => entry.kind === "replace" || entry.kind === "denied");
  if (permanent) return permanent.kind === "denied" ? "denied" : "needs new login";
  const limited = account.exclusions.filter((entry) => entry.until !== null);
  if (limited.length === 0) return "available";
  const until = Math.max(...limited.map((entry) => entry.until ?? 0));
  return `limited until ${new Date(until * 1000).toISOString()}`;
}

/** Zwraca czas wygaśnięcia tokenu w zapisie ISO albo kreskę. */
function expiryText(account: AccountView): string {
  return account.tokenExpiresAt === null ? "-" : new Date(account.tokenExpiresAt).toISOString();
}

function listText(accounts: readonly AccountView[], active: string | undefined): string {
  if (accounts.length === 0) return "No accounts are logged in.";
  return accounts
    .map((account) => {
      const marker = account.name === active ? "*" : " ";
      const label = account.transient ? " (environment)" : "";
      return `${marker} ${account.name}${label}  ${account.kind}  ${accountStatus(account)}  token expires: ${expiryText(account)}`;
    })
    .join("\n");
}

function accountsView(message: string, accounts: readonly AccountView[], active: string | undefined, group: string): ViewModel {
  const rows: TableCell[][] = accounts.map((account) => [
    account.name === active,
    account.name,
    account.kind,
    account.transient,
    accountStatus(account),
    expiryText(account),
    account.inflight,
  ]);
  const root = panel("Accounts");
  root.children = [
    markdown(message),
    keyValue([
      { key: "group", value: group },
      { key: "active", value: active ?? "-" },
    ]),
    table(
      [
        { key: "active", label: "Active" },
        { key: "name", label: "Account" },
        { key: "kind", label: "Kind" },
        { key: "transient", label: "Environment" },
        { key: "status", label: "Status" },
        { key: "expires", label: "Token expires" },
        { key: "inflight", label: "Requests", align: "right" },
      ],
      rows,
    ),
  ];
  return viewModel(root, { source: "account" });
}

function result(context: AccountCommandContext, action: AccountAction["kind"], ok: boolean, message: string): AccountCommandResult {
  const accounts = context.registry.view();
  const active = context.registry.activeFor(context.group);
  const text = action === "list" && ok ? listText(accounts, active) : message;
  return { ok, action, text, view: accountsView(message, accounts, active, context.group), accounts };
}

async function perform(action: AccountAction, context: AccountCommandContext): Promise<AccountCommandResult> {
  const registry = context.registry;
  switch (action.kind) {
    case "invalid":
      return result(context, action.kind, false, action.message);
    case "list":
      return result(context, action.kind, true, "Accounts");
    case "switch":
      await registry.switchTo(context.group, action.name);
      return result(context, action.kind, true, `Switched to account ${action.name}; the next request uses its token.`);
    case "login": {
      if (!context.login) return result(context, action.kind, false, "Login is not available in this mode.");
      const login = await context.login(action.name);
      await registry.add(
        {
          name: action.name,
          kind: login.credential.kind === "apiKey" ? "apiKey" : "oauth",
          ...(login.label !== undefined && { label: login.label }),
          ...(login.credentialsPath !== undefined && { credentialsPath: login.credentialsPath }),
        },
        login.credential,
      );
      return result(context, action.kind, true, `Logged in account ${action.name}; other accounts stay logged in.`);
    }
    case "logout": {
      if (registry.isTransient(action.name))
        return result(context, action.kind, false, `Account ${action.name} comes from the environment and cannot be logged out.`);
      if (!registry.list().some((entry) => entry.name === action.name))
        return result(context, action.kind, false, `unknown account: ${action.name}`);
      if (context.revoke) await context.revoke(action.name);
      await registry.remove(action.name);
      return result(context, action.kind, true, `Logged out account ${action.name}.`);
    }
  }
}

/**
 * Wykonuje polecenie `/account`, rozpoznając operację z argumentów i realizując ją w kontekście
 * przekazanych zależności. Błąd rejestru kont oraz inne wyjątki są przechwytywane i zwracane jako
 * wynik nieudany z komunikatem opisującym przyczynę, bez propagacji wyjątku do warstwy wywołującej.
 *
 * @param args Argumenty polecenia w postaci łańcucha znaków albo listy tokenów.
 * @param context Kontekst polecenia z rejestrem kont, grupą sesji oraz opcjonalnymi procedurami
 *   logowania i unieważnienia.
 * @returns Obietnica wyniku polecenia z tekstem dla terminala, modelem widoku oraz widokiem kont.
 * @remarks Operacje `switch`, `login` oraz `logout` modyfikują stan rejestru kont.
 */
async function runAccountCommand(args: string | readonly string[], context: AccountCommandContext): Promise<AccountCommandResult> {
  const action = parseAccountArgs(args);
  try {
    return await perform(action, context);
  } catch (error) {
    const message = error instanceof AccountError ? error.message : `account command failed: ${(error as Error).message}`;
    return result(context, action.kind, false, message);
  }
}

export { USAGE as ACCOUNT_USAGE, accountStatus, parseAccountArgs, runAccountCommand };
export type { AccountAction, AccountCommandContext, AccountCommandResult, LoginResult };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
