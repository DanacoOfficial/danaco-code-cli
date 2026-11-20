// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: pozostałe wbudowane polecenia lokalne wiersza poleceń „/” Danaco Code.
// Odpowiedzialność: moduł udostępnia dalsze polecenia grupy podstawowej obejmujące tryby odpowiedzi,
// cele tury, przegląd i przewijanie historii, rozgałęzianie sesji, przegląd wieloagentowy oraz
// otwarcie kolejnych widoków i ustawień; polecenia odczytu budują tekst z migawki stanu, a polecenia
// zmieniające stan zlecają czynność hostowi przez efekt.
// Zależności: moduł korzysta z typów Command, CommandResult i RewindMode modułu typów poleceń oraz
// z funkcji diagnostyki umiejętności modułu umiejętności.

import type { Command, CommandResult, RewindMode } from "../types.ts";
import { runSkillDoctor, skillDirectoriesFromEnv, skillDoctorReport } from "../../skills/index.ts";

/** Dopuszczalne sposoby rysowania interfejsu terminala przyjmowane przez polecenie wyboru
 * renderera. */
const RENDERERS = ["default", "fullscreen"];

/** Polecenie przedstawiające koszt sesji, zużycie limitu oraz statystyki aktywności. */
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

/** Polecenie przełączające tryb planu z akceptacją działań; wywołane w trybie planu przywraca tryb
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

/** Polecenie przełączające tryb szybkich odpowiedzi. */
const fast: Command = {
  name: "fast",
  aliases: [],
  description: "Przełącza tryb szybkich odpowiedzi.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Przełączono tryb szybkich odpowiedzi.", effect: { kind: "toggle", feature: "fast" } }),
};

/** Polecenie przełączające tryb zwięzłych odpowiedzi. */
const brief: Command = {
  name: "brief",
  aliases: [],
  description: "Przełącza tryb zwięzłych odpowiedzi.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Przełączono tryb zwięzłych odpowiedzi.", effect: { kind: "toggle", feature: "brief" } }),
};

/** Polecenie przełączające wstrzymanie korzystania z pamięci projektu. */
const pauseMemory: Command = {
  name: "pause-memory",
  aliases: [],
  description: "Wstrzymuje korzystanie z pamięci projektu.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Przełączono wstrzymanie korzystania z pamięci.", effect: { kind: "toggle", feature: "memory" } }),
};

/** Polecenie ustawiające cel sprawdzany przed zakończeniem tury; pusty argument kończy się prośbą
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

/** Polecenie wybierające styl odpowiedzi modelu; pusty argument kończy się prośbą o podanie nazwy
 * stylu. */
const outputStyle: Command = {
  name: "output-style",
  aliases: [],
  description: "Wybiera styl odpowiedzi modelu.",
  argumentHint: "<nazwa stylu>",
  kind: "local",
  run: (args) => {
    if (args === "") return { text: "Podaj nazwę stylu odpowiedzi." };
    return { text: "Ustawiono styl odpowiedzi: " + args + ".", effect: { kind: "setOutputStyle", style: args } };
  },
};

/** Polecenie uruchamiające sesję od nowa. */
const restart: Command = {
  name: "restart",
  aliases: [],
  description: "Uruchamia sesję od nowa.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Ponowne uruchamianie sesji.", effect: { kind: "restart" } }),
};

/** Dopuszczalne zakresy cofnięcia stanu przyjmowane przez polecenie przewijania. */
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

/** Polecenie cofające rozmowę i pliki do stanu sprzed wskazanej tury; bez argumentu przedstawia
 * wykaz tur. */
const rewind: Command = {
  name: "rewind",
  aliases: ["undo"],
  description: "Cofa rozmowę i pliki do stanu sprzed wskazanej tury; bez argumentu pokazuje wykaz tur.",
  argumentHint: "[tura] [both|conversation|code]",
  kind: "local",
  run: rewindEffect,
};

/** Polecenie kopiujące rozmowę do nowej sesji i przechodzące do niej; opcjonalny argument ustala
 * tytuł nowej sesji. */
const branch: Command = {
  name: "branch",
  aliases: [],
  description: "Kopiuje rozmowę do nowej sesji i przechodzi do niej.",
  argumentHint: "[tytuł]",
  kind: "local",
  run: (args) => ({ text: "", effect: args === "" ? { kind: "branch" } : { kind: "branch", title: args } }),
};

/** Polecenie kopiujące rozmowę do nowej sesji bez przejścia do niej; z poleceniem uruchamia w niej
 * turę w tle. */
const fork: Command = {
  name: "fork",
  aliases: [],
  description: "Kopiuje rozmowę do nowej sesji bez przejścia do niej; z poleceniem uruchamia w niej turę w tle.",
  argumentHint: "[polecenie]",
  kind: "local",
  run: (args) => ({ text: "", effect: args === "" ? { kind: "fork" } : { kind: "fork", prompt: args } }),
};

/** Polecenie uruchamiające podagenta z pełnym kontekstem i podanym poleceniem; pusty argument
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

/** Polecenie uruchamiające przegląd zmian przez wielu agentów. */
const ultrareview: Command = {
  name: "ultrareview",
  aliases: [],
  description: "Uruchamia przegląd zmian przez wielu agentów.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Uruchamianie przeglądu wieloagentowego.", effect: { kind: "review" } }),
};

/** Polecenie ustawiające kolor paska wpisywania w sesji; pusty argument kończy się prośbą o podanie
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

/** Polecenie wybierające sposób rysowania interfejsu terminala; nieznany sposób kończy się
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

/** Polecenie przeładowujące umiejętności. */
const reloadSkills: Command = {
  name: "reload-skills",
  aliases: [],
  description: "Przeładowuje umiejętności.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Przeładowywanie umiejętności.", effect: { kind: "reload", target: "skills" } }),
};

/** Polecenie przeładowujące pluginy produktu. */
const reloadPlugins: Command = {
  name: "reload-plugins",
  aliases: [],
  description: "Przeładowuje wtyczki.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Przeładowywanie wtyczek.", effect: { kind: "reload", target: "plugins" } }),
};

/** Polecenie sprawdzające nagłówki frontmatter umiejętności i wypisujące pliki z uszkodzonym
 * nagłówkiem. */
const skillDoctor: Command = {
  name: "skill-doctor",
  aliases: [],
  description: "Sprawdza nagłówki frontmatter umiejętności i wypisuje pliki z uszkodzonym nagłówkiem.",
  argumentHint: "",
  kind: "local",
  run: (_args, ctx) => ({ text: skillDoctorReport(runSkillDoctor(skillDirectoriesFromEnv(ctx.cwd, process.env))) }),
};

/** Polecenie otwierające widok skrótów klawiszowych. */
const keybindings: Command = {
  name: "keybindings",
  aliases: [],
  description: "Otwiera widok skrótów klawiszowych.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Otwieranie skrótów klawiszowych.", effect: { kind: "openView", view: "keybindings" } }),
};

/** Polecenie otwierające ustawienia paska stanu. */
const statusline: Command = {
  name: "statusline",
  aliases: [],
  description: "Otwiera ustawienia paska stanu.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Otwieranie ustawień paska stanu.", effect: { kind: "openView", view: "statusline" } }),
};

/** Polecenie otwierające widok pętli pracy. */
const loops: Command = {
  name: "loops",
  aliases: [],
  description: "Otwiera widok pętli pracy.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Otwieranie widoku pętli pracy.", effect: { kind: "openView", view: "loops" } }),
};

/** Polecenie otwierające widok zmian roboczych w repozytorium. */
const diff: Command = {
  name: "diff",
  aliases: [],
  description: "Otwiera widok zmian roboczych w repozytorium.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Otwieranie widoku zmian.", effect: { kind: "openView", view: "diff" } }),
};

/** Polecenie wczytujące treść pliku do bieżącej rozmowy; pusty argument kończy się prośbą o podanie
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
 * @returns Lista definicji poleceń obejmujących tryby odpowiedzi, cele, przewijanie i rozgałęzianie
 *   sesji, przegląd wieloagentowy oraz otwarcie kolejnych widoków i ustawień.
 */
function moreCommands(): Command[] {
  return [
    usage, plan, fast, brief, pauseMemory, goal, outputStyle, restart, rewind, branch, fork, subtask,
    ultrareview, color, tui, reloadSkills, reloadPlugins, skillDoctor, keybindings, statusline, loops, diff, importFile,
  ];
}

export { moreCommands };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
