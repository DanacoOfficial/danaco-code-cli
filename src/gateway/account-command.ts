// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł komendy `/account`. Zamienia argumenty komendy na operację rejestru kont (lista,
// przełączenie, logowanie, wylogowanie) i zwraca wynik tekstowy oraz model widoku dla klienta
// terminalowego i okienkowego.

import { keyValue, markdown, panel, table, viewModel } from "../view/index.ts";
import type { TableCell, ViewModel } from "../view/index.ts";
import { AccountError } from "./accounts.ts";
import type { AccountCredential, AccountRegistry, AccountView } from "./accounts.ts";
import { validAccountName } from "./account-setup.ts";

// --- Typy ---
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

// --- Rozbiór argumentów ---
/** Tekst pomocy komendy. */
const USAGE = "usage: /account list | switch <name> | login <name> | logout <name>";

/** Zamienia argumenty komendy na operację; brak argumentów oznacza listę. */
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

// --- Prezentacja ---
/** Zwraca opis stanu konta: dostępne, zablokowane do terminu albo oczekujące na wymianę. */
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

/** Buduje tekst listy kont dla terminala; aktywne konto grupy oznacza gwiazdką. */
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

/** Buduje model widoku: komunikat i tabelę kont z oznaczeniem aktywnego konta grupy. */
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

/** Składa wynik komendy z bieżącego stanu rejestru. */
function result(context: AccountCommandContext, action: AccountAction["kind"], ok: boolean, message: string): AccountCommandResult {
  const accounts = context.registry.view();
  const active = context.registry.activeFor(context.group);
  const text = action === "list" && ok ? listText(accounts, active) : message;
  return { ok, action, text, view: accountsView(message, accounts, active, context.group), accounts };
}

// --- Wykonanie ---
/** Wykonuje operację na rejestrze; błędy rejestru i logowania zwraca jako wynik niepowodzenia. */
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

/** Wykonuje komendę `/account` z argumentami i zwraca tekst oraz model widoku. */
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
