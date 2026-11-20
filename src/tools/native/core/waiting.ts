// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: waiting (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł rozpoznaje i odrzuca polecenia nieodpowiednie do uruchomienia na pierwszym
//   planie: polecenia oczekujące na zdarzenie zewnętrzne, polecenia o nieustalonej statycznie nazwie
//   programu oraz polecenia konsolowe zastrzeżone dla Operatora. Udostępnia także kontrolę polecenia
//   realizowaną przez strażnicę programu terminal, gdy integrator ją podłączył.
// Zależności: dialekt składni polecenia z modułu rozbioru wiersza polecenia, klasa błędu narzędzia i
//   kontekst narzędzia z modułu kontraktu, funkcja składania kodu z modułu analizy kodu osadzonego
//   oraz reguły poleceń oczekujących z modułu reguł oczekiwania.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { CommandDialect } from "./cmdline.ts";
import { ToolError } from "./contract.ts";
import type { ToolContext } from "./contract.ts";
import { foldCode } from "./embedded.ts";
import { denyWaiting, inspectWaiting } from "./waitrules.ts";
import type { WaitingOptions } from "./waitrules.ts";

const PLAIN_WORD = /^(?:(?:[\w.~-]*\/)*[A-Za-z][\w.-]*)?$/;

/**
 * Usuwa zapis maskujący nazwę programu: cudzysłowy wokół pojedynczego słowa, puste cudzysłowy
 * w środku słowa oraz ukośnik wsteczny przed literą na początku słowa. Napisy ze spacjami zostają.
 */
function plainCommand(command: string): string {
  let output = "";
  for (const token of command.matchAll(/'([^']*)'|"((?:[^"\\]|\\[^])*)"|\\[^]|[^'"\\]+|[^]/g)) {
    const inner = token[1] ?? token[2];
    if (inner !== undefined) output += PLAIN_WORD.test(inner) ? inner : token[0];
    else if (token[0].length === 2 && token[0].startsWith("\\") && /[A-Za-z]/.test(token[0].charAt(1)) && !/[\w.:\\]$/.test(output)) output += token[0].charAt(1);
    else output += token[0];
  }
  return output;
}

/** Nazwa pierwszego polecenia czekającego według rozbioru składni; `null`, gdy polecenie nie czeka. */
function findWaitingCommand(command: string, dialect: CommandDialect = "bash", options: WaitingOptions = {}): string | null {
  return inspectWaiting(command, dialect, options).find((finding) => finding.kind === "waiting")?.name ?? null;
}

/** Odrzuca polecenie czekające (`ERR waiting_command`) albo o nazwie programu nieustalonej statycznie (`ERR unresolved_program`). */
function rejectWaitingCommand(command: string, dialect: CommandDialect = "bash", options: WaitingOptions = {}): void {
  denyWaiting(command, dialect, options);
}

const OPERATOR_PROGRAM = /prompt[-_]?(?:query|q[\w-]*[*?\]}]|[*?[{])|sub[-_]?(?:assist|a[\w-]*[*?\]}]|[*?[{])/i;
const CONSOLE_FILE = /\bcli(?:\.ts)?\b|\bcl[*?[][\w*?[\]{}.]*|\bc[*?[{][\w*?[\]{}]*\.ts\b|(?:^|[\s/])[*?[][\w*?[\]{}]*\.ts\b/;

/**
 * Odmawia uruchomienia poleceń konsolowych Operatora (`prompt-query/cli.ts`, `sub-assist/cli.ts`): kolejką
 * i asystentami bocznymi steruje wyłącznie Operator. Ocena obejmuje nazwę złożoną z części, wzorzec nazw w miejscu
 * nazwy katalogu albo pliku oraz wejście w katalog programu przed uruchomieniem pliku.
 */
function rejectOperatorConsole(command: string): void {
  const plain = foldCode(plainCommand(command));
  if (!OPERATOR_PROGRAM.test(plain) || !CONSOLE_FILE.test(plain)) return;
  throw new ToolError("operator_required", "Polecenie konsolowe Operatora (prompt-query, sub-assist) jest odrzucane.", "Kolejką i asystentami bocznymi steruje wyłącznie Operator; agent odczytuje liczbę pozycji narzędziem PromptQuery.");
}

/** Strażnica programu terminal udostępniana innym programom interfejsem `terminal`. */
interface TerminalReview {
  review(command: string, cwd?: string): string | null;
}

/**
 * Kontrola polecenia uruchamianego przez program inny niż terminal (zadanie terminowe, test, dowód): konsola
 * Operatora zawsze, a polecenia interaktywne i ścieżki chronione strażnicą programu terminal, gdy integrator ją podłączył.
 */
function reviewByTerminal(context: ToolContext, command: string, cwd?: string): void {
  rejectOperatorConsole(command);
  let terminal: TerminalReview;
  try {
    terminal = context.service<TerminalReview>("terminal");
  } catch (failure) {
    if (failure instanceof ToolError && failure.code === "service_missing") return;
    throw failure;
  }
  const reason = terminal.review(command, cwd);
  if (reason !== null && reason !== "") throw new ToolError("command_rejected", reason);
}

export { findWaitingCommand, plainCommand, rejectWaitingCommand, rejectOperatorConsole, reviewByTerminal };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
