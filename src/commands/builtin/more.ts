// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Pozostałe polecenia lokalne grupy podstawowej: tryby odpowiedzi, cele, przegląd historii oraz
// otwarcie dalszych widoków. Odczyty budują tekst z kontekstu, a zmiany zlecają efekt hostowi.

import type { Command, CommandResult, RewindMode } from "../types.ts";
import { runSkillDoctor, skillDirectoriesFromEnv, skillDoctorReport } from "../../skills/index.ts";

const RENDERERS = ["default", "fullscreen"];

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

const fast: Command = {
  name: "fast",
  aliases: [],
  description: "Przełącza tryb szybkich odpowiedzi.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Przełączono tryb szybkich odpowiedzi.", effect: { kind: "toggle", feature: "fast" } }),
};

const brief: Command = {
  name: "brief",
  aliases: [],
  description: "Przełącza tryb zwięzłych odpowiedzi.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Przełączono tryb zwięzłych odpowiedzi.", effect: { kind: "toggle", feature: "brief" } }),
};

const pauseMemory: Command = {
  name: "pause-memory",
  aliases: [],
  description: "Wstrzymuje korzystanie z pamięci projektu.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Przełączono wstrzymanie korzystania z pamięci.", effect: { kind: "toggle", feature: "memory" } }),
};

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

const restart: Command = {
  name: "restart",
  aliases: [],
  description: "Uruchamia sesję od nowa.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Ponowne uruchamianie sesji.", effect: { kind: "restart" } }),
};

const REWIND_MODES: readonly RewindMode[] = ["both", "conversation", "code"];

/** Argumenty `/rewind`: numer tury i zakres; bez numeru polecenie pokazuje wykaz tur. */
function rewindEffect(args: string): CommandResult {
  const [turnText = "", modeText = "both", ...rest] = args.split(/\s+/).filter((part) => part !== "");
  if (turnText === "") return { text: "", effect: { kind: "rewind" } };
  const turn = Number(turnText);
  const mode = REWIND_MODES.find((item) => item === modeText);
  if (!Number.isInteger(turn) || turn < 1 || mode === undefined || rest.length > 0) return { text: "Użycie: /rewind [tura] [both|conversation|code]." };
  return { text: "", effect: { kind: "rewind", turn, mode } };
}

const rewind: Command = {
  name: "rewind",
  aliases: ["undo"],
  description: "Cofa rozmowę i pliki do stanu sprzed wskazanej tury; bez argumentu pokazuje wykaz tur.",
  argumentHint: "[tura] [both|conversation|code]",
  kind: "local",
  run: rewindEffect,
};

const branch: Command = {
  name: "branch",
  aliases: [],
  description: "Kopiuje rozmowę do nowej sesji i przechodzi do niej.",
  argumentHint: "[tytuł]",
  kind: "local",
  run: (args) => ({ text: "", effect: args === "" ? { kind: "branch" } : { kind: "branch", title: args } }),
};

const fork: Command = {
  name: "fork",
  aliases: [],
  description: "Kopiuje rozmowę do nowej sesji bez przejścia do niej; z poleceniem uruchamia w niej turę w tle.",
  argumentHint: "[polecenie]",
  kind: "local",
  run: (args) => ({ text: "", effect: args === "" ? { kind: "fork" } : { kind: "fork", prompt: args } }),
};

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

const ultrareview: Command = {
  name: "ultrareview",
  aliases: [],
  description: "Uruchamia przegląd zmian przez wielu agentów.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Uruchamianie przeglądu wieloagentowego.", effect: { kind: "review" } }),
};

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

const reloadSkills: Command = {
  name: "reload-skills",
  aliases: [],
  description: "Przeładowuje umiejętności.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Przeładowywanie umiejętności.", effect: { kind: "reload", target: "skills" } }),
};

const reloadPlugins: Command = {
  name: "reload-plugins",
  aliases: [],
  description: "Przeładowuje wtyczki.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Przeładowywanie wtyczek.", effect: { kind: "reload", target: "plugins" } }),
};

const skillDoctor: Command = {
  name: "skill-doctor",
  aliases: [],
  description: "Sprawdza nagłówki frontmatter umiejętności i wypisuje pliki z uszkodzonym nagłówkiem.",
  argumentHint: "",
  kind: "local",
  run: (_args, ctx) => ({ text: skillDoctorReport(runSkillDoctor(skillDirectoriesFromEnv(ctx.cwd, process.env))) }),
};

const keybindings: Command = {
  name: "keybindings",
  aliases: [],
  description: "Otwiera widok skrótów klawiszowych.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Otwieranie skrótów klawiszowych.", effect: { kind: "openView", view: "keybindings" } }),
};

const statusline: Command = {
  name: "statusline",
  aliases: [],
  description: "Otwiera ustawienia paska stanu.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Otwieranie ustawień paska stanu.", effect: { kind: "openView", view: "statusline" } }),
};

const loops: Command = {
  name: "loops",
  aliases: [],
  description: "Otwiera widok pętli pracy.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Otwieranie widoku pętli pracy.", effect: { kind: "openView", view: "loops" } }),
};

const diff: Command = {
  name: "diff",
  aliases: [],
  description: "Otwiera widok zmian roboczych w repozytorium.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Otwieranie widoku zmian.", effect: { kind: "openView", view: "diff" } }),
};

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

function moreCommands(): Command[] {
  return [
    usage, plan, fast, brief, pauseMemory, goal, outputStyle, restart, rewind, branch, fork, subtask,
    ultrareview, color, tui, reloadSkills, reloadPlugins, skillDoctor, keybindings, statusline, loops, diff, importFile,
  ];
}

export { moreCommands };
