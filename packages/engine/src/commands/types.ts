// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/commands/types.ts
// Responsibility:   moduł definiuje kontrakt typów poleceń lokalnych i promptowych, obejmujący migawkę stanu sesji przekazywaną do polecenia, zbiór efektów zlecanych hostowi oraz strukturę wyniku wykonania; dzięki temu polecenie działa wyłącznie na danych wejściowych i nie sięga do rdzenia Code CLI.
// Dependencies:     moduł korzysta z typu WorkPanelAction modułu widoku panelu zadań oraz z typu CacheInspection modułu inspekcji cache oraz z typu OutputStyleEntry modułu stylów odpowiedzi.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { WorkPanelAction } from "../view/work-panel.ts";
import type { CacheInspection } from "../cache/inspection.ts";
import type { OutputStyleEntry } from "../output-styles/select.ts";

/**
 * Typ określa zakres cofnięcia stanu sesji przez polecenie przewijania. Wartość `both` cofa jednocześnie
 * rozmowę oraz zawartość plików, wartość `conversation` cofa wyłącznie przebieg rozmowy, a wartość
 * `code` cofa wyłącznie stan plików w przestrzeni roboczej.
 */
type RewindMode = "both" | "conversation" | "code";

/** Rodzaj polecenia: lokalne wykonuje host, promptowe rozwija się w treść dla modelu. */
type CommandKind = "local" | "prompt";

/**
 * Typ opisuje efekt zlecany hostowi w wyniku wykonania polecenia. Każdy wariant jest opatrzony polem `kind`,
 * które jednoznacznie określa rodzaj żądanej czynności oraz jej parametry; sposób realizacji
 * efektu zależy od trybu uruchomienia produktu i pozostaje poza zakresem poleceń.
 */
type CommandEffect =
  | { kind: "none" }
  | { kind: "clear" }
  | { kind: "compact"; instructions: string }
  | { kind: "quit" }
  | { kind: "setModel"; model: string }
  | { kind: "setPermissionMode"; mode: string }
  | { kind: "resume"; sessionId?: string }
  | { kind: "openConfig" }
  | { kind: "sendPrompt"; prompt: string }
  | { kind: "setEffort"; level: string }
  | { kind: "setAutoCompact"; tokens: number }
  | { kind: "rename"; title: string }
  | { kind: "addDir"; path: string }
  | { kind: "setCwd"; path: string }
  | { kind: "export"; path: string }
  | { kind: "copy" }
  | { kind: "setTheme"; theme: string }
  | { kind: "setOutputStyle"; style: string }
  | { kind: "openView"; view: string }
  | { kind: "workPanel"; action: WorkPanelAction }
  | { kind: "toggle"; feature: string }
  | { kind: "reload"; target: string }
  | { kind: "setGoal"; goal: string }
  | { kind: "extendedPlan"; task: string }
  | { kind: "restart" }
  | { kind: "rewind"; turn?: number; mode?: RewindMode }
  | { kind: "branch"; title?: string }
  | { kind: "fork"; prompt?: string }
  | { kind: "subtask"; prompt: string }
  | { kind: "review" }
  | { kind: "setColor"; color: string }
  | { kind: "setRenderer"; renderer: string }
  | { kind: "importFile"; path: string }
  | { kind: "manageMcp"; action: string; server: string }
  | { kind: "editMemory"; scope: string }
  | { kind: "operatorTool"; tool: string; input: Record<string, unknown>; window?: string }
  | { kind: "memory"; action: MemoryAction };

/**
 * Typ opisuje czynność na pamięci sesji zlecaną hostowi przez polecenie pamięci. Wariant `show` żąda
 * przedstawienia zawartości pamięci, wariant `add` dodaje wpis w wskazanym zakresie z opcjonalnym
 * typem, wariant `forget` usuwa wpis o podanym identyfikatorze, a wariant `mode` zmienia stan
 * automatycznego uzupełniania pamięci.
 */
type MemoryAction =
  | { kind: "show" }
  | { kind: "add"; scope: "project" | "user" | "session"; text: string; type?: string }
  | { kind: "forget"; id: string }
  | { kind: "mode"; mode: "on" | "off" | "pause" | "resume" | "toggle" };

/**
 * Interfejs opisuje wynik wykonania polecenia. Pole `text` zawiera komunikat tekstowy przeznaczony do przedstawienia
 * użytkownikowi, opcjonalne pole `view` przenosi model widoku do renderowania przez host, a
 * opcjonalne pole `effect` wskazuje czynność, którą host ma wykonać po zakończeniu polecenia.
 */
interface CommandResult {
  text: string;
  view?: unknown;
  effect?: CommandEffect;
}

/**
 * Interfejs opisuje skonfigurowany serwer MCP. Pole `name` zawiera nazwę serwera, pole `status` jego bieżący
 * stan, opcjonalne pole `scope` zasięg konfiguracji, a opcjonalne pole `toolCount` liczbę narzędzi
 * zadeklarowanych w konfiguracji serwera.
 */
interface McpServerInfo {
  name: string;
  status: string;
  scope?: string;
  toolCount?: number;
}

/**
 * Interfejs opisuje skonfigurowany hook zdarzeń narzędzi. Pole `event` wskazuje zdarzenie wyzwalające, pole
 * `command` polecenie uruchamiane w odpowiedzi, opcjonalne pole `source` źródło konfiguracji, a
 * opcjonalne pole `matcher` wzorzec dopasowania narzędzia.
 */
interface HookConfigInfo {
  event: string;
  command: string;
  source?: string;
  matcher?: string;
}

/**
 * Interfejs opisuje plik instrukcji pamięci zarządzany przez integratora. Pole `path` zawiera ścieżkę pliku
 * instrukcji, a pole `scope` zakres jego obowiązywania.
 */
interface MemoryFileInfo {
  path: string;
  scope: string;
}

/**
 * Interfejs opisuje umiejętność dostępną w sesji. Pole `name` zawiera nazwę umiejętności, opcjonalne pole
 * `source` jej źródło, a opcjonalne pole `description` zwięzły opis przeznaczenia.
 */
interface SkillInfo {
  name: string;
  source?: string;
  description?: string;
}

/** Migawka stanu sesji tylko do odczytu; zmianę stanu zleca się przez efekt. */
interface CommandContext {
  model: string;
  permissionMode: string;
  cwd: string;
  sessionId: string;
  danacoVersion: string;
  protocolVersion: string;
  tools: string[];
  skills: string[];
  slashCommands: string[];
  mcpServers: { name: string; status: string }[];
  memoryFiles: string[];
  hooks: string[];
  mcpServersConfigured?: McpServerInfo[];
  hooksConfigured?: HookConfigInfo[];
  memoryFilesManaged?: MemoryFileInfo[];
  skillsManaged?: SkillInfo[];
  models: { code: string; label: string }[];
  costUsd: number;
  turns: number;
  contextTokens: number;
  contextLimit: number;
  cache?: CacheInspection | undefined;
  context?: ContextSnapshot;
  /** Wykaz dostępnych stylów odpowiedzi z oznaczeniem stylu bieżącego; host bez wyboru stylów pomija pole. */
  outputStyles?: OutputStyleEntry[] | undefined;
}

/**
 * Interfejs opisuje migawkę stanu zajętości okna kontekstu sesji. Pole `autoCompactWindow` zawiera rozmiar okna
 * automatycznej kompakcji w tokenach, pole `source` źródło tej wartości, pole `threshold` próg
 * uruchomienia streszczania, pole `autoCompactEnabled` informację o włączeniu automatycznej
 * kompakcji, pole `level` bieżący poziom zajętości, a opcjonalne pola `indicator` oraz `notice`
 * tekstowy wskaźnik i komunikat przekazywane przez host.
 */
interface ContextSnapshot {
  autoCompactWindow: number;
  source: string;
  threshold: number;
  autoCompactEnabled: boolean;
  level: "ok" | "warn" | "compact" | "blocked";
  indicator: string | undefined;
  notice: string | undefined;
}

/**
 * Interfejs opisuje definicję pojedynczego polecenia wiersza poleceń „/”. Pole `name` zawiera nazwę polecenia, pole
 * `aliases` zbiór nazw równoważnych, pole `description` opis przeznaczenia prezentowany w pomocy,
 * pole `argumentHint` podpowiedź składni argumentów, a pole `kind` rodzaj polecenia. Metoda `run`
 * wykonuje polecenie dla przekazanego argumentu oraz migawki stanu sesji i zwraca wynik, także w
 * postaci obietnicy, gdy wykonanie jest asynchroniczne.
 */
interface Command {
  name: string;
  aliases: string[];
  description: string;
  argumentHint: string;
  kind: CommandKind;
  run(args: string, context: CommandContext): CommandResult | Promise<CommandResult>;
}

export type {
  CommandKind,
  CommandEffect,
  CommandResult,
  CommandContext,
  ContextSnapshot,
  Command,
  McpServerInfo,
  HookConfigInfo,
  MemoryAction,
  MemoryFileInfo,
  RewindMode,
  SkillInfo,
};

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
