// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Dalsze polecenia lokalne: ustawienia sesji, katalogi robocze, zapis i podgląd rozmowy oraz
// otwarcie widoków zadań i agentów. Zmiany zlecają efekt hostowi, a odczyty budują tekst z kontekstu.

import { parseWorkPanelAction } from "../../view/work-panel.ts";
import type { Command, CommandResult } from "../types.ts";

const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"];
const THEMES = ["dark", "light"];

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

const rename: Command = {
  name: "rename",
  aliases: [],
  description: "Zmienia nazwę bieżącej sesji.",
  argumentHint: "<nazwa>",
  kind: "local",
  run: (args) => {
    if (args === "") return { text: "Podaj nową nazwę sesji." };
    return { text: "Zmieniono nazwę sesji na " + args + ".", effect: { kind: "rename", title: args } };
  },
};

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

const copy: Command = {
  name: "copy",
  aliases: [],
  description: "Kopiuje ostatnią odpowiedź modelu.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Skopiowano ostatnią odpowiedź.", effect: { kind: "copy" } }),
};

const init: Command = {
  name: "init",
  aliases: [],
  description: "Tworzy plik instrukcji projektu DANACO.md.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Tworzenie pliku instrukcji projektu.", effect: { kind: "init" } }),
};

/** Bez argumentów otwiera panel; z argumentami zleca hostowi sterowanie Operatora zadaniami w tle. */
function runTasks(args: string): CommandResult {
  if (args.trim() === "") return { text: "Otwieranie widoku zadań.", effect: { kind: "openView", view: "tasks" } };
  const parsed = parseWorkPanelAction(args);
  if (!parsed.ok) return { text: parsed.error };
  return { text: "", effect: { kind: "workPanel", action: parsed.action } };
}

const tasks: Command = {
  name: "tasks",
  aliases: [],
  description: "Pokazuje panel zadań w tle work-N: stan, limity równoległości i priorytety; zatrzymuje zadanie i zmienia limity.",
  argumentHint: "[stop work-N | parallel [Narzędzie] N | priority work-N|Narzędzie P | queue N]",
  kind: "local",
  run: (args) => runTasks(args),
};

const agents: Command = {
  name: "agents",
  aliases: ["list-agents"],
  description: "Otwiera widok agentów działających w tle.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Otwieranie widoku agentów.", effect: { kind: "openView", view: "agents" } }),
};

function extraCommands(): Command[] {
  return [recap, effort, autocompact, theme, rename, addDir, cd, exportCommand, copy, init, tasks, agents];
}

export { extraCommands };
