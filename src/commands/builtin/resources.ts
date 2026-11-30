// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: wbudowane polecenia zasobów wiersza poleceń „/” Danaco Code.
// Odpowiedzialność: moduł udostępnia polecenia przedstawiające zasoby sesji, to jest hooki zdarzeń
// narzędzi, serwery MCP, pliki instrukcji i wpisy pamięci oraz umiejętności; przy danych
// skonfigurowanych przez integratora polecenia przedstawiają pozycje zarządzane, a w ich braku listę
// wczytaną w bieżącej sesji, natomiast czynności na pamięci oraz przełączanie serwerów MCP zlecają
// hostowi przez efekt.
// Zależności: moduł korzysta z typów Command, CommandContext, McpServerInfo i MemoryAction modułu
// typów poleceń.

import type { Command, CommandContext, McpServerInfo, MemoryAction } from "../types.ts";

/**
 * Składa listę punktowaną z elementów tekstowych albo zwraca komunikat zastępczy, gdy lista jest
 * pusta.
 *
 * @param items Elementy do przedstawienia w liście punktowanej.
 * @param empty Komunikat zwracany, gdy lista nie zawiera elementów.
 * @returns Wielowierszowa lista punktowana albo komunikat zastępczy.
 */
function listOrEmpty(items: string[], empty: string): string {
  return items.length === 0 ? empty : items.map((item) => "- " + item).join("\n");
}

/**
 * Buduje jednowierszowy opis serwera MCP obejmujący jego stan, zakres oraz narzędzia odczytane z
 * wykazu sesji albo liczbę narzędzi zadeklarowaną w konfiguracji serwera.
 *
 * @param tools Wykaz nazw narzędzi dostępnych w sesji, filtrowany po przedrostku serwera.
 * @param server Opis serwera MCP z nazwą, stanem oraz opcjonalnym zakresem i liczbą narzędzi.
 * @returns Jednowierszowy opis serwera przeznaczony do przedstawienia w zestawieniu.
 */
function describeMcpServer(tools: string[], server: McpServerInfo): string {
  const prefix = "mcp__" + server.name + "__";
  const names = tools.filter((tool) => tool.startsWith(prefix)).map((tool) => tool.slice(prefix.length));
  const scope = server.scope ? ", zakres " + server.scope : "";
  const count =
    names.length > 0
      ? " (narzędzia: " + names.join(", ") + ")"
      : server.toolCount && server.toolCount > 0
        ? " (narzędzia: " + String(server.toolCount) + ")"
        : "";
  return server.name + " — " + server.status + scope + count;
}

const MCP_ACTIONS = ["reconnect", "enable", "disable"];

/** Polecenie przedstawiające konfigurację hooków zdarzeń narzędzi, pogrupowaną według zdarzenia,
 * albo listę hooków wczytanych w sesji, gdy brak danych skonfigurowanych. */
const hooks: Command = {
  name: "hooks",
  aliases: [],
  description: "Pokazuje konfigurację hooków dla zdarzeń narzędzi.",
  argumentHint: "",
  kind: "local",
  run: (_args, ctx) => {
    const configured = ctx.hooksConfigured ?? [];
    if (configured.length === 0) return { text: listOrEmpty(ctx.hooks, "Brak skonfigurowanych hooków.") };
    const byEvent = new Map<string, string[]>();
    for (const hook of configured) {
      const detail = hook.command + (hook.matcher ? " [" + hook.matcher + "]" : "") + (hook.source ? " (" + hook.source + ")" : "");
      byEvent.set(hook.event, [...(byEvent.get(hook.event) ?? []), detail]);
    }
    const blocks = [...byEvent.entries()].map(([event, items]) => event + ":\n" + items.map((item) => "  - " + item).join("\n"));
    return { text: blocks.join("\n") };
  },
};

/** Polecenie przedstawiające skonfigurowane serwery MCP oraz zlecające ich przełączenie; bez
 * argumentu przedstawia zestawienie serwerów, a z argumentem zleca hostowi wskazaną czynność. */
const mcp: Command = {
  name: "mcp",
  aliases: [],
  description: "Zarządza serwerami MCP: pokazuje skonfigurowane serwery i zleca ich przełączenie.",
  argumentHint: "[reconnect|enable|disable [<serwer>|all]]",
  kind: "local",
  run: (args, ctx) => {
    const servers: McpServerInfo[] = ctx.mcpServersConfigured ?? ctx.mcpServers;
    if (args === "") {
      const rows = servers.map((server) => describeMcpServer(ctx.tools, server));
      return { text: listOrEmpty(rows, "Brak skonfigurowanych serwerów MCP.") };
    }
    const parts = args.split(/\s+/);
    const action = parts[0] ?? "";
    if (!MCP_ACTIONS.includes(action)) return { text: "Podaj działanie: " + MCP_ACTIONS.join(", ") + " [<serwer>|all]." };
    const server = parts.slice(1).join(" ").trim() || "all";
    return { text: "Zlecono " + action + " dla serwera " + server + ".", effect: { kind: "manageMcp", action, server } };
  },
};

const MEMORY_HINT = "[edit | add [--scope project|user|session] [--type user|feedback|project|reference] <tekst> | forget <id> | on | off | pause | resume]";
const MEMORY_MODES: readonly string[] = ["on", "off", "pause", "resume"];
const MEMORY_OPTION = /^--(scope|type)\s+(\S+)\s*/;

/**
 * Rozkłada argument czynności dodania wpisu pamięci na zakres, typ oraz treść. Opcje `--scope` i
 * `--type` poprzedzają treść wpisu, a zakres domyślny to projekt.
 *
 * @param args Argument czynności dodania zawierający opcje i treść wpisu.
 * @returns Czynność dodania wpisu pamięci albo komunikat o błędzie, gdy zakres jest nieprawidłowy
 *   lub treść wpisu jest pusta.
 */
function parseMemoryAdd(args: string): MemoryAction | string {
  let rest = args;
  let scope = "project";
  let type: string | undefined;
  for (let option = MEMORY_OPTION.exec(rest); option !== null; option = MEMORY_OPTION.exec(rest)) {
    if (option[1] === "scope") scope = option[2] ?? "";
    else type = option[2];
    rest = rest.slice(option[0].length);
  }
  if (scope !== "project" && scope !== "user" && scope !== "session") return "Zakres wpisu musi być jednym z: project, user, session.";
  if (rest.trim() === "") return "Podaj treść wpisu pamięci.";
  return { kind: "add", scope, text: rest.trim(), ...(type !== undefined && { type }) };
}

/**
 * Rozpoznaje czynność pamięci na podstawie pierwszego słowa argumentu i deleguje rozkład czynności
 * dodania. Brak słowa albo słowo wskazujące podgląd oznacza przedstawienie zawartości pamięci.
 *
 * @param args Argument polecenia pamięci wskazujący czynność oraz jej parametry.
 * @returns Rozpoznana czynność pamięci albo komunikat o błędzie, gdy czynność jest niepełna lub
 *   nierozpoznana.
 */
function parseMemoryAction(args: string): MemoryAction | string {
  const trimmed = args.trim();
  const head = trimmed.split(/\s+/)[0] ?? "";
  const rest = trimmed.slice(head.length).trim();
  if (head === "" || head === "show") return { kind: "show" };
  if (head === "add") return parseMemoryAdd(rest);
  if (head === "forget") return rest === "" ? "Podaj identyfikator wpisu pamięci." : { kind: "forget", id: rest };
  if (MEMORY_MODES.includes(head) && rest === "") return { kind: "mode", mode: head as "on" | "off" | "pause" | "resume" };
  return "Użycie: /memory " + MEMORY_HINT;
}

/**
 * Buduje tekst wykazu plików instrukcji pamięci, przedstawiając pliki zarządzane przez integratora
 * wraz z zakresem albo, w ich braku, pliki instrukcji wczytane w sesji.
 *
 * @param ctx Migawka stanu sesji zawierająca pliki pamięci zarządzane oraz wczytane.
 * @returns Tekst wykazu plików instrukcji pamięci albo komunikat zastępczy, gdy wykaz jest pusty.
 */
function memoryFilesText(ctx: CommandContext): string {
  const managed = ctx.memoryFilesManaged ?? [];
  if (managed.length === 0) return listOrEmpty(ctx.memoryFiles, "Brak wczytanych plików pamięci.");
  return managed.map((file) => "- " + file.path + " (" + file.scope + ")").join("\n");
}

/**
 * Polecenie pamięci: przedstawia pliki instrukcji i wpisy pamięci, otwiera pliki do edycji, dodaje
 * i usuwa wpisy oraz steruje stanem pamięci automatycznej. Pliki instrukcji pochodzą z migawki
 * sesji, a wpisy oraz tryb pamięci dostarcza host, któremu czynność zlecana jest przez efekt.
 */
const memory: Command = {
  name: "memory",
  aliases: [],
  description: "Pokazuje pliki instrukcji i wpisy pamięci, otwiera pliki do edycji, dodaje i usuwa wpisy oraz włącza, wyłącza i wstrzymuje pamięć automatyczną.",
  argumentHint: MEMORY_HINT,
  kind: "local",
  run: (args, ctx) => {
    if (args.trim() === "edit") return { text: "Otwieranie plików pamięci do edycji.", effect: { kind: "editMemory", scope: "project" } };
    const action = parseMemoryAction(args);
    if (typeof action === "string") return { text: action };
    const files = action.kind === "show" ? memoryFilesText(ctx) : "";
    return { text: files, effect: { kind: "memory", action } };
  },
};

/** Polecenie przedstawiające umiejętności dostępne w sesji, z ich źródłem i opisem przy danych
 * zarządzanych albo z listą wczytaną w sesji. */
const skills: Command = {
  name: "skills",
  aliases: [],
  description: "Wypisuje umiejętności dostępne w sesji.",
  argumentHint: "",
  kind: "local",
  run: (_args, ctx) => {
    const managed = ctx.skillsManaged ?? [];
    if (managed.length === 0) return { text: listOrEmpty(ctx.skills, "Brak dostępnych umiejętności.") };
    return {
      text: managed
        .map((skill) => "- " + skill.name + (skill.source ? " (" + skill.source + ")" : "") + (skill.description ? " — " + skill.description : ""))
        .join("\n"),
    };
  },
};

/**
 * Zwraca zestaw wbudowanych poleceń zasobów.
 *
 * @returns Lista definicji poleceń zasobów: hooków, serwerów MCP, pamięci oraz umiejętności.
 */
function resourceCommands(): Command[] {
  return [hooks, mcp, memory, skills];
}

export { resourceCommands };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
