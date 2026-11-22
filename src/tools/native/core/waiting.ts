// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: waiting (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł rozpoznaje i odrzuca polecenia nieodpowiednie do uruchomienia na pierwszym
//   planie: polecenia oczekujące na zdarzenie zewnętrzne oraz polecenia o nieustalonej statycznie nazwie
//   programu. Udostępnia także kontrolę polecenia realizowaną
//   przez strażnicę programu terminal, gdy integrator ją podłączył.
// Zależności: dialekt składni polecenia z modułu rozbioru wiersza polecenia, klasa błędu narzędzia i
//   kontekst narzędzia z modułu kontraktu oraz reguły poleceń oczekujących z modułu reguł oczekiwania.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { CommandDialect } from "./cmdline.ts";
import { ToolError } from "./contract.ts";
import type { ToolContext } from "./contract.ts";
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

/** Typ dotyczy: strażnica programu terminal udostępniana innym programom interfejsem `terminal`. */
interface TerminalReview {
  review(command: string, cwd?: string): string | null;
}

/**
 * Kontrola polecenia uruchamianego przez program inny niż terminal (zadanie terminowe, test, dowód):
 * polecenia interaktywne i czekające ocenia strażnica programu terminal, gdy integrator ją podłączył.
 */
function reviewByTerminal(context: ToolContext, command: string, cwd?: string): void {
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

export { findWaitingCommand, plainCommand, rejectWaitingCommand, reviewByTerminal };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
