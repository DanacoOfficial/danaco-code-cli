// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/commands/builtin/more.ts
// Responsibility:   moduł udostępnia dalsze polecenia grupy podstawowej obejmujące tryby odpowiedzi, cele tury, przegląd i przewijanie historii, rozgałęzianie sesji, przegląd wieloagentowy oraz otwarcie kolejnych widoków i ustawień; polecenia odczytu budują tekst z migawki stanu, a polecenia zmieniające stan zlecają czynność hostowi przez efekt.
// Dependencies:     moduł korzysta z typów Command, CommandResult i RewindMode modułu typów poleceń oraz z funkcji diagnostyki umiejętności modułu umiejętności oraz z typów wykazu stylów odpowiedzi modułu stylów odpowiedzi.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { processEnvironment } from "@danaco-code-cli/config/environment.ts";
import type { Command, CommandResult, RewindMode } from "../types.ts";
import { runSkillDoctor, skillDirectoriesFromEnv, skillDoctorReport } from "../../skills/index.ts";
import type { OutputStyleEntry, OutputStyleSource } from "../../output-styles/index.ts";

/** Stała zawiera dopuszczalne sposoby rysowania interfejsu terminala przyjmowane przez polecenie wyboru
 * renderera. */
const RENDERERS = ["default", "fullscreen"];

/** Stała definiuje polecenie przedstawiające koszt sesji, zużycie limitu oraz statystyki aktywności. */
const usage: Command = {
  name: "usage",
  aliases: ["stats"],
  description: "Pokazuje koszt sesji, zużycie limitu i statystyki aktywności.",
  argumentHint: "",
  kind: "local",
  run: (_args, ctx) => ({
    text: "Koszt " + ctx.costUsd.toFixed(4) + " USD, tury " + String(ctx.turns) + ", kontekst " + String(ctx.contextTokens) + " z " + String(ctx.contextLimit) + " tokenów.",
  }),
};

/** Stała definiuje polecenie przełączające tryb planu z akceptacją działań; wywołane w trybie planu przywraca tryb
 * poprzedni. */
const plan: Command = {
  name: "plan",
  aliases: [],
  description: "Włącza tryb planu z akceptacją działań, a wywołane w trybie planu przywraca tryb poprzedni.",
  argumentHint: "",
  kind: "local",
  run: (_args, ctx) =>
    ctx.permissionMode === "plan"
      ? { text: "Wyłączono tryb planu.", effect: { kind: "toggle", feature: "plan" } }
      : { text: "Włączono tryb planu.", effect: { kind: "setPermissionMode", mode: "plan" } },
};

/** Stała definiuje polecenie przełączające tryb szybkich odpowiedzi. */
const fast: Command = {
  name: "fast",
  aliases: [],
  description: "Przełącza tryb szybkich odpowiedzi.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Przełączono tryb szybkich odpowiedzi.", effect: { kind: "toggle", feature: "fast" } }),
};

/** Stała definiuje polecenie przełączające tryb zwięzłych odpowiedzi. */
const brief: Command = {
  name: "brief",
  aliases: [],
  description: "Przełącza tryb zwięzłych odpowiedzi.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Przełączono tryb zwięzłych odpowiedzi.", effect: { kind: "toggle", feature: "brief" } }),
};

/** Stała definiuje polecenie przełączające wstrzymanie korzystania z pamięci projektu. */
const pauseMemory: Command = {
  name: "pause-memory",
  aliases: [],
  description: "Wstrzymuje korzystanie z pamięci projektu.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Przełączono wstrzymanie korzystania z pamięci.", effect: { kind: "toggle", feature: "memory" } }),
};

/** Stała definiuje polecenie ustawiające cel sprawdzany przed zakończeniem tury; pusty argument kończy się prośbą
 * o podanie treści celu. */
const goal: Command = {
  name: "goal",
  aliases: [],
  description: "Ustawia cel sprawdzany przed zakończeniem tury.",
  argumentHint: "<treść celu>",
  kind: "local",
  run: (args) => {
    if (args === "") return { text: "Podaj treść celu." };
    return { text: "Ustawiono cel: " + args + ".", effect: { kind: "setGoal", goal: args } };
  },
};

/** Stała definiuje polecenie planowania rozszerzonego: tryb planu, trzy agenty eksploracji, agent krytyki i ExitPlanMode. */
const ultraplan: Command = {
  name: "ultraplan",
  aliases: [],
  description: "Planowanie rozszerzone: trzy agenty eksploracji, agent krytyki i zatwierdzenie planu.",
  argumentHint: "<zadanie>",
  kind: "local",
  run: (args) => {
    if (args === "") return { text: "Podaj zadanie do zaplanowania." };
    return { text: "Rozpoczęto planowanie rozszerzone: " + args + ".", effect: { kind: "extendedPlan", task: args } };
  },
};

/** Stała mapuje pochodzenie definicji stylu na etykietę prezentowaną na liście stylów odpowiedzi. */
const STYLE_SOURCE_LABELS: Record<OutputStyleSource, string> = {
  "built-in": "wbudowany",
  user: "konto",
  project: "projekt",
  policy: "polityka",
  plugin: "plugin",
};

/**
 * Składa tekst wykazu stylów odpowiedzi: nagłówek z nazwą stylu bieżącego, po jednym wierszu na styl
 * z oznaczeniem gwiazdką stylu obowiązującego, opisem i pochodzeniem oraz wiersz ze składnią polecenia.
 *
 * @param styles Wykaz stylów z migawki sesji albo undefined, gdy host nie obsługuje wyboru stylów.
 * @returns Tekst wykazu albo komunikat o niedostępności wyboru stylów.
 */
function outputStyleList(styles: readonly OutputStyleEntry[] | undefined): string {
  if (styles === undefined || styles.length === 0) return "Wybór stylu odpowiedzi nie jest dostępny w tej sesji.";
  const width = Math.max(...styles.map((style) => style.name.length));
  const current = styles.find((style) => style.active)?.name ?? "default";
  const rows = styles.map(
    (style) => `${style.active ? "*" : " "} ${style.name.padEnd(width)}  ${style.description} [${STYLE_SOURCE_LABELS[style.source]}]`,
  );
  return [
    `Style odpowiedzi (bieżący: ${current}):`,
    ...rows,
    "",
    "Użycie: /output-style <nazwa stylu>. Wielkość liter w nazwie nie ma znaczenia, a zmiana obowiązuje od następnej wiadomości.",
  ].join("\n");
}

/**
 * Stała definiuje polecenie wyboru stylu odpowiedzi modelu. Bez argumentu polecenie przedstawia dostępne
 * style z opisem i oznaczeniem stylu bieżącego, a z nazwą zleca hostowi zmianę stylu; komunikat o wyniku
 * zmiany, także o nieznanej nazwie, zwraca host.
 */
const outputStyle: Command = {
  name: "output-style",
  aliases: [],
  description: "Pokazuje dostępne style odpowiedzi albo ustawia wybrany styl.",
  argumentHint: "[nazwa stylu]",
  kind: "local",
  run: (args, ctx) => {
    const requested = args.trim();
    if (requested === "") return { text: outputStyleList(ctx.outputStyles) };
    return { text: "", effect: { kind: "setOutputStyle", style: requested } };
  },
};

/** Stała definiuje polecenie uruchamiające sesję od nowa. */
const restart: Command = {
  name: "restart",
  aliases: [],
  description: "Uruchamia sesję od nowa.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Ponowne uruchamianie sesji.", effect: { kind: "restart" } }),
};

/** Stała zawiera dopuszczalne zakresy cofnięcia stanu przyjmowane przez polecenie przewijania. */
const REWIND_MODES: readonly RewindMode[] = ["both", "conversation", "code"];

/**
 * Rozkłada argument polecenia przewijania na numer tury oraz zakres cofnięcia i buduje odpowiedni
 * efekt. Brak numeru tury zleca przedstawienie wykazu tur, a wartości spoza zakresu albo nadmiarowe
 * składniki kończą się komunikatem o składni.
 *
 * @param args Argument polecenia zawierający opcjonalny numer tury oraz zakres cofnięcia.
 * @returns Wynik polecenia z efektem przewijania albo komunikatem o poprawnej składni.
 */
function rewindEffect(args: string): CommandResult {
  const [turnText = "", modeText = "both", ...rest] = args.split(/\s+/).filter((part) => part !== "");
  if (turnText === "") return { text: "", effect: { kind: "rewind" } };
  const turn = Number(turnText);
  const mode = REWIND_MODES.find((item) => item === modeText);
  if (!Number.isInteger(turn) || turn < 1 || mode === undefined || rest.length > 0) return { text: "Użycie: /rewind [tura] [both|conversation|code]." };
  return { text: "", effect: { kind: "rewind", turn, mode } };
}

/** Stała definiuje polecenie cofające rozmowę i pliki do stanu sprzed wskazanej tury; bez argumentu przedstawia
 * wykaz tur. */
const rewind: Command = {
  name: "rewind",
  aliases: ["undo"],
  description: "Cofa rozmowę i pliki do stanu sprzed wskazanej tury; bez argumentu pokazuje wykaz tur.",
  argumentHint: "[tura] [both|conversation|code]",
  kind: "local",
  run: rewindEffect,
};

/** Stała definiuje polecenie kopiujące rozmowę do nowej sesji i przechodzące do niej; opcjonalny argument ustala
 * tytuł nowej sesji. */
const branch: Command = {
  name: "branch",
  aliases: [],
  description: "Kopiuje rozmowę do nowej sesji i przechodzi do niej.",
  argumentHint: "[tytuł]",
  kind: "local",
  run: (args) => ({ text: "", effect: args === "" ? { kind: "branch" } : { kind: "branch", title: args } }),
};

/** Stała definiuje polecenie kopiujące rozmowę do nowej sesji bez przejścia do niej; z poleceniem uruchamia w niej
 * turę w tle. */
const fork: Command = {
  name: "fork",
  aliases: [],
  description: "Kopiuje rozmowę do nowej sesji bez przejścia do niej; z poleceniem uruchamia w niej turę w tle.",
  argumentHint: "[polecenie]",
  kind: "local",
  run: (args) => ({ text: "", effect: args === "" ? { kind: "fork" } : { kind: "fork", prompt: args } }),
};

/** Stała definiuje polecenie uruchamiające podagenta z pełnym kontekstem i podanym poleceniem; pusty argument
 * kończy się prośbą o podanie polecenia. */
const subtask: Command = {
  name: "subtask",
  aliases: [],
  description: "Uruchamia podagenta z pełnym kontekstem i podanym poleceniem.",
  argumentHint: "<polecenie>",
  kind: "local",
  run: (args) => {
    if (args === "") return { text: "Podaj polecenie dla podagenta." };
    return { text: "Uruchamianie podagenta.", effect: { kind: "subtask", prompt: args } };
  },
};

/** Stała definiuje polecenie uruchamiające przegląd zmian przez wielu agentów. */
const ultrareview: Command = {
  name: "ultrareview",
  aliases: [],
  description: "Uruchamia przegląd zmian przez wielu agentów.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Uruchamianie przeglądu wieloagentowego.", effect: { kind: "review" } }),
};

/** Stała definiuje polecenie ustawiające kolor paska wpisywania w sesji; pusty argument kończy się prośbą o podanie
 * koloru. */
const color: Command = {
  name: "color",
  aliases: [],
  description: "Ustawia kolor paska wpisywania w sesji.",
  argumentHint: "<kolor>",
  kind: "local",
  run: (args) => {
    if (args === "") return { text: "Podaj kolor." };
    return { text: "Ustawiono kolor paska na " + args + ".", effect: { kind: "setColor", color: args } };
  },
};

/** Stała definiuje polecenie wybierające sposób rysowania interfejsu terminala; nieznany sposób kończy się
 * komunikatem bez zmiany stanu. */
const tui: Command = {
  name: "tui",
  aliases: [],
  description: "Wybiera sposób rysowania interfejsu terminala.",
  argumentHint: "<default|fullscreen>",
  kind: "local",
  run: (args) => {
    if (!RENDERERS.includes(args)) return { text: "Podaj tryb: default albo fullscreen." };
    return { text: "Ustawiono tryb interfejsu: " + args + ".", effect: { kind: "setRenderer", renderer: args } };
  },
};

/** Stała definiuje polecenie przeładowujące umiejętności. */
const reloadSkills: Command = {
  name: "reload-skills",
  aliases: [],
  description: "Przeładowuje umiejętności.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Przeładowywanie umiejętności.", effect: { kind: "reload", target: "skills" } }),
};

/** Stała definiuje polecenie przeładowujące pluginy produktu. */
const reloadPlugins: Command = {
  name: "reload-plugins",
  aliases: [],
  description: "Przeładowuje pluginy.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Przeładowywanie wtyczek.", effect: { kind: "reload", target: "plugins" } }),
};

/** Stała definiuje polecenie sprawdzające nagłówki frontmatter umiejętności i wypisujące pliki z uszkodzonym
 * nagłówkiem. */
const skillDoctor: Command = {
  name: "skill-doctor",
  aliases: [],
  description: "Sprawdza nagłówki frontmatter umiejętności i wypisuje pliki z uszkodzonym nagłówkiem.",
  argumentHint: "",
  kind: "local",
  run: (_args, ctx) => ({ text: skillDoctorReport(runSkillDoctor(skillDirectoriesFromEnv(ctx.cwd, processEnvironment()))) }),
};

/** Stała definiuje polecenie otwierające widok skrótów klawiszowych. */
const keybindings: Command = {
  name: "keybindings",
  aliases: [],
  description: "Otwiera widok skrótów klawiszowych.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Otwieranie skrótów klawiszowych.", effect: { kind: "openView", view: "keybindings" } }),
};

/** Stała definiuje polecenie otwierające ustawienia paska stanu. */
const statusline: Command = {
  name: "statusline",
  aliases: [],
  description: "Otwiera ustawienia paska stanu.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Otwieranie ustawień paska stanu.", effect: { kind: "openView", view: "statusline" } }),
};

/** Stała definiuje polecenie otwierające widok pętli pracy. */
const loops: Command = {
  name: "loops",
  aliases: [],
  description: "Otwiera widok pętli pracy.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Otwieranie widoku pętli pracy.", effect: { kind: "openView", view: "loops" } }),
};

/** Stała definiuje polecenie otwierające widok zmian roboczych w repozytorium. */
const diff: Command = {
  name: "diff",
  aliases: [],
  description: "Otwiera widok zmian roboczych w repozytorium.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Otwieranie widoku zmian.", effect: { kind: "openView", view: "diff" } }),
};

/** Stała definiuje polecenie wczytujące treść pliku do bieżącej rozmowy; pusty argument kończy się prośbą o podanie
 * ścieżki. */
const importFile: Command = {
  name: "import",
  aliases: [],
  description: "Wczytuje treść pliku do bieżącej rozmowy.",
  argumentHint: "<ścieżka>",
  kind: "local",
  run: (args) => {
    if (args === "") return { text: "Podaj ścieżkę pliku do wczytania." };
    return { text: "Wczytywanie pliku " + args + ".", effect: { kind: "importFile", path: args } };
  },
};

/**
 * Zwraca zestaw pozostałych wbudowanych poleceń grupy podstawowej.
 *
 * @returns Lista definicji poleceń obejmujących tryby odpowiedzi, cele, przewijanie i rozgałęzianie sesji, przegląd wieloagentowy oraz otwarcie kolejnych widoków i ustawień.
 */
function moreCommands(): Command[] {
  return [
    usage, plan, fast, brief, pauseMemory, goal, ultraplan, outputStyle, restart, rewind, branch, fork, subtask,
    ultrareview, color, tui, reloadSkills, reloadPlugins, skillDoctor, keybindings, statusline, loops, diff, importFile,
  ];
}

export { moreCommands };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
