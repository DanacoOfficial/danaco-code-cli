// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/commands/builtin/extra.ts
// Responsibility:   moduł udostępnia dalsze polecenia lokalne obejmujące ustawienia sesji, katalogi robocze, zapis i kopiowanie rozmowy oraz otwarcie widoków zadań i agentów; polecenia zmieniające stan zlecają czynność hostowi przez efekt, a polecenia odczytu budują tekst z migawki stanu. Polecenie init jest poleceniem promptowym, którego treść trafia do modelu jako wiadomość tury.
// Dependencies:     moduł korzysta z funkcji rozkładu czynności panelu zadań modułu widoku panelu zadań oraz z typów Command i CommandResult modułu typów poleceń.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { parseWorkPanelAction } from "../../view/work-panel.ts";
import type { Command, CommandResult } from "../types.ts";

/** To dopuszczalne poziomy wysiłku rozumowania przyjmowane przez polecenie wyboru poziomu. */
const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"];
/** To dopuszczalne motywy okna przyjmowane przez polecenie zmiany motywu. */
const THEMES = ["dark", "light"];

/** To polecenie przypominające bieżącą sesję: identyfikator, model, liczbę tur oraz koszt. */
const recap: Command = {
  name: "recap",
  aliases: [],
  description: "Przypomina bieżącą sesję: model, liczbę tur i koszt.",
  argumentHint: "",
  kind: "local",
  run: (_args, ctx) => ({
    text: "Sesja " + (ctx.sessionId || "—") + " na modelu " + (ctx.model || "—") + ": tury " + String(ctx.turns) + ", koszt " + ctx.costUsd.toFixed(4) + " USD.",
  }),
};

/** Polecenie ustawiające poziom wysiłku rozumowania; nieznany poziom kończy się komunikatem bez
 * zmiany stanu. */
const effort: Command = {
  name: "effort",
  aliases: [],
  description: "Ustawia poziom wysiłku rozumowania.",
  argumentHint: "<low|medium|high|xhigh|max>",
  kind: "local",
  run: (args) => {
    if (!EFFORT_LEVELS.includes(args)) return { text: "Podaj poziom: " + EFFORT_LEVELS.join(", ") + "." };
    return { text: "Ustawiono poziom wysiłku na " + args + ".", effect: { kind: "setEffort", level: args } };
  },
};

/** Polecenie ustawiające okno automatycznej kompakcji sesji; przyjmuje liczbę tokenów z opcjonalnym
 * przyrostkiem skali, a wartość niedodatnia kończy się komunikatem bez zmiany stanu. */
const autocompact: Command = {
  name: "autocompact",
  aliases: [],
  description: "Ustawia okno autokompakcji sesji; próg streszczania leży 13000 tokenów poniżej okna efektywnego.",
  argumentHint: "<liczba tokenów, np. 150000 albo 150k>",
  kind: "local",
  run: (args) => {
    const text = args.trim().toLowerCase();
    const multiplier = text.endsWith("m") ? 1e6 : text.endsWith("k") ? 1000 : 1;
    const tokens = Math.round(Number.parseFloat(multiplier === 1 ? text : text.slice(0, -1)) * multiplier);
    if (!Number.isFinite(tokens) || tokens <= 0) return { text: "Podaj dodatnią liczbę tokenów." };
    return { text: "", effect: { kind: "setAutoCompact", tokens } };
  },
};

/** Polecenie zmieniające motyw okna na jasny albo ciemny; nieznany motyw kończy się komunikatem
 * bez zmiany stanu. */
const theme: Command = {
  name: "theme",
  aliases: [],
  description: "Zmienia motyw okna na jasny albo ciemny.",
  argumentHint: "<dark|light>",
  kind: "local",
  run: (args) => {
    if (!THEMES.includes(args)) return { text: "Podaj motyw: dark albo light." };
    return { text: "Zmieniono motyw na " + args + ".", effect: { kind: "setTheme", theme: args } };
  },
};

/** Polecenie zmieniające nazwę bieżącej sesji; pusty argument kończy się prośbą o podanie nazwy. */
const rename: Command = {
  name: "rename",
  aliases: ["name"],
  description: "Zmienia nazwę bieżącej sesji.",
  argumentHint: "<nazwa>",
  kind: "local",
  run: (args) => {
    if (args === "") return { text: "Podaj nową nazwę sesji." };
    return { text: "Zmieniono nazwę sesji na " + args + ".", effect: { kind: "rename", title: args } };
  },
};

/** Polecenie dodające katalog roboczy do sesji; pusty argument kończy się prośbą o podanie
 * ścieżki. */
const addDir: Command = {
  name: "add-dir",
  aliases: [],
  description: "Dodaje katalog roboczy do sesji.",
  argumentHint: "<ścieżka>",
  kind: "local",
  run: (args) => {
    if (args === "") return { text: "Podaj ścieżkę katalogu." };
    return { text: "Katalog roboczy do dodania: " + args + ".", effect: { kind: "addDir", path: args } };
  },
};

/** Polecenie zmieniające katalog roboczy sesji; pusty argument kończy się prośbą o podanie
 * ścieżki. */
const cd: Command = {
  name: "cd",
  aliases: [],
  description: "Zmienia katalog roboczy sesji.",
  argumentHint: "<ścieżka>",
  kind: "local",
  run: (args) => {
    if (args === "") return { text: "Podaj ścieżkę katalogu." };
    return { text: "Katalog roboczy zmieniony na " + args + ".", effect: { kind: "setCwd", path: args } };
  },
};

/** Polecenie zapisujące rozmowę do pliku; pusty argument kończy się prośbą o podanie ścieżki
 * docelowej. */
const exportCommand: Command = {
  name: "export",
  aliases: [],
  description: "Zapisuje rozmowę do pliku.",
  argumentHint: "<ścieżka>",
  kind: "local",
  run: (args) => {
    if (args === "") return { text: "Podaj ścieżkę pliku docelowego." };
    return { text: "Zapisywanie rozmowy do " + args + ".", effect: { kind: "export", path: args } };
  },
};

/** To polecenie kopiujące ostatnią odpowiedź modelu. */
const copy: Command = {
  name: "copy",
  aliases: [],
  description: "Kopiuje ostatnią odpowiedź modelu.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Skopiowano ostatnią odpowiedź.", effect: { kind: "copy" } }),
};

/** Treść promptu polecenia init, zlecająca modelowi analizę repozytorium i utworzenie pliku
 * instrukcji projektu dla kolejnych sesji Code CLI. */
const INIT_PROMPT = `Please analyze this codebase and create a DANACO.md file, which will be given to future instances of Danaco Code CLI to operate in this repository.

What to add:
1. Commands that will be commonly used, such as how to build, lint, and run tests. Include the necessary commands to develop in this codebase, such as how to run a single test.
2. High-level code architecture and structure so that future instances can be productive more quickly. Focus on the "big picture" architecture that requires reading multiple files to understand.

Usage notes:
- If there's already a DANACO.md, suggest improvements to it.
- When you make the initial DANACO.md, do not repeat yourself and do not include obvious instructions like "Provide helpful error messages to users", "Write unit tests for all new utilities", "Never include sensitive information (API keys, tokens) in code or commits".
- Avoid listing every component or file structure that can be easily discovered.
- Don't include generic development practices.
- If there are Cursor rules (in .cursor/rules/ or .cursorrules) or Copilot rules (in .github/copilot-instructions.md), make sure to include the important parts.
- If there is a README.md, make sure to include the important parts.
- Do not make up information such as "Common Development Tasks", "Tips for Development", "Support and Documentation" unless this is expressly included in other files that you read.
- Be sure to prefix the file with the following text:

\`\`\`
# DANACO.md

This file provides guidance to Danaco Code CLI when working with code in this repository.
\`\`\``;

/** Polecenie promptowe analizujące kod projektu i tworzące plik instrukcji; jego treść trafia do
 * modelu jako wiadomość tury. */
const init: Command = {
  name: "init",
  aliases: [],
  description: "Analizuje kod projektu i tworzy plik instrukcji DANACO.md.",
  argumentHint: "",
  kind: "prompt",
  run: () => ({ text: INIT_PROMPT }),
};

/**
 * Wykonuje polecenie zadań: bez argumentu zleca otwarcie widoku zadań, a z argumentem rozkłada
 * czynność panelu zadań i zleca ją hostowi przez efekt.
 *
 * @param args Argument polecenia wskazujący czynność panelu zadań albo pusty argument.
 * @returns Wynik polecenia z efektem otwarcia widoku albo czynności panelu zadań, a przy błędnym rozkładzie komunikat o błędzie.
 */
function runTasks(args: string): CommandResult {
  if (args.trim() === "") return { text: "Otwieranie widoku zadań.", effect: { kind: "openView", view: "tasks" } };
  const parsed = parseWorkPanelAction(args);
  if (!parsed.ok) return { text: parsed.error };
  return { text: "", effect: { kind: "workPanel", action: parsed.action } };
}

/** To polecenie przedstawiające panel zadań w tle oraz sterujące nimi: zatrzymaniem zadania, limitami
 * równoległości i priorytetami. */
const tasks: Command = {
  name: "tasks",
  aliases: ["bashes"],
  description: "Pokazuje panel zadań w tle work-N: stan, limity równoległości i priorytety; zatrzymuje zadanie i zmienia limity.",
  argumentHint: "[stop work-N | parallel [Narzędzie] N | priority work-N|Narzędzie P | queue N]",
  kind: "local",
  run: (args) => runTasks(args),
};

/** Polecenie promptowe uruchamiające synchronizację projektu projektowego przez wbudowany skill design-sync. */
const designSync: Command = {
  name: "design-sync",
  aliases: [],
  description: "Synchronizuje bibliotekę komponentów projektu z projektem projektowym według skilla design-sync.",
  argumentHint: "[ścieżka lub opis zakresu]",
  kind: "prompt",
  run: (args) => ({
    text:
      "Użyj skilla design-sync i wykonaj synchronizację biblioteki komponentów tego projektu z projektem projektowym. " +
      "Skrypty skilla leżą w jego katalogu scripts/. Postępuj według instrukcji skilla krok po kroku." +
      (args.trim() === "" ? "" : " Zakres: " + args.trim() + "."),
  }),
};

/** To polecenie otwierające widok agentów działających w tle. */
const agents: Command = {
  name: "agents",
  aliases: ["list-agents"],
  description: "Otwiera widok agentów działających w tle.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Otwieranie widoku agentów.", effect: { kind: "openView", view: "agents" } }),
};

/**
 * Zwraca zestaw wbudowanych poleceń uzupełniających.
 *
 * @returns Lista definicji poleceń uzupełniających obejmujących ustawienia sesji, katalogi robocze, zapis i kopiowanie rozmowy, polecenie init oraz widoki zadań i agentów.
 */
function extraCommands(): Command[] {
  return [recap, effort, autocompact, theme, rename, addDir, cd, exportCommand, copy, init, tasks, agents, designSync];
}

export { extraCommands };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
