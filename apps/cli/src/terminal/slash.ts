// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           apps/cli/src/terminal/slash.ts
// Responsibility:   moduł buduje migawkę stanu dla poleceń rejestru sektora poleceń, uruchamia rozpoznane polecenie ukośnikowe oraz realizuje jego efekt w zakresie możliwym w sesji terminala, w tym polecenia sesji: wznowienie, rozwidlenie, gałąź, przewinięcie i zmianę tytułu, a także efekty uprawnień, kontekstu, pamięci i stylu odpowiedzi.
// Dependencies:     moduł korzysta z sektorów poleceń, Code CLI, Operatora, uprawnień, sesji, pamięci oraz panelu pracy narzędzi, a także z funkcji rozwiązywania ścieżek biblioteki standardowej.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { resolve } from "node:path";
import { contextSnapshot } from "@danaco-code-cli/engine/commands/index.ts";
import type { Command, CommandContext, CommandEffect } from "@danaco-code-cli/engine/commands/index.ts";
import type { Engine } from "@danaco-code-cli/engine/engine/index.ts";
import type { OperatorHost } from "@danaco-code-cli/engine/operator/host.ts";
import type { PermissionRuntime } from "@danaco-code-cli/engine/permissions/context.ts";
import type { SessionRecord } from "@danaco-code-cli/engine/session/resume.ts";
import type { Rewinder } from "@danaco-code-cli/engine/session/rewind.ts";
import { branchSwitch, forkSwitch, resumeSwitch } from "@danaco-code-cli/engine/session/switch.ts";
import type { SessionSwitcher, SwitchOutcome } from "@danaco-code-cli/engine/session/switch.ts";
import { sessionWorkPanel, workPanelAction } from "@danaco-code-cli/engine/tools/native-adapter/work-panel.ts";
import { memoryActionOf } from "@danaco-code-cli/engine/memory/auto-memory.ts";
import { t } from "@danaco-code-cli/i18n/catalog.ts";

/** Interfejs opisuje rejestr poleceń ukośnikowych, który udostępnia wykaz poleceń oraz rozpoznanie polecenia z wiersza wejścia. */
interface SlashRegistry {
  list(): Command[];
  parse(input: string): { command: Command; args: string } | undefined;
}

/** `switch` przechodzi do innej sesji, `clear` do nowej sesji po `/clear`; `prefill` wypełnia wiersz wejścia treścią odciętej tury. */
type SlashOutcome =
  | { kind: "none" }
  | { kind: "text"; text: string }
  | { kind: "prompt"; text: string }
  | { kind: "quit" }
  | { kind: "switch"; sessionId: string; text: string; title?: string }
  | { kind: "clear"; text: string }
  | { kind: "prefill"; text: string; prefill: string }
  | { kind: "compact"; instructions: string };

interface SlashEngine
  extends Pick<
      Engine,
      | "model"
      | "session"
      | "toolNames"
      | "skills"
      | "programs"
      | "setModel"
      | "context"
      | "setAutoCompact"
      | "compact"
      | "reloadPlugins"
      | "reloadSkills"
      | "setOutputStyle"
      | "instructions"
      | "memory"
    >,
    Partial<Pick<Engine, "cache" | "outputStyles">> {
  rewind?: Pick<Rewinder, "list" | "preview" | "turn">;
  record?(entry: SessionRecord): void;
}

/** Host sesji terminala udostępniający Code CLI, rejestr poleceń i zależności realizacji efektów. */
interface SlashHost {
  engine: SlashEngine;
  registry: SlashRegistry;
  version: string;
  cwd: string;
  permissionMode?: string;
  permissions?: Pick<PermissionRuntime, "mode" | "setMode" | "leavePlan" | "addDirectory">;
  /** Wejście Operatora terminala; wiersz polecenia wpisany w terminalu jest kanałem atestowanym. */
  operator?: Pick<OperatorHost, "command">;
  sessions?: SessionSwitcher;
  /** Pytanie tak/nie w terminalu; bez niego polecenia wymagające potwierdzenia wykonują się od razu. */
  confirm?(question: string): Promise<boolean>;
  /** Licznik sesji terminala: koszt odpowiedzi modelu w dolarach i liczba tur modelu od startu sesji. */
  ledger?: SessionLedger;
}

/** Ten opis zawiera licznik sesji terminala aktualizowany po każdej odpowiedzi modelu i każdej zakończonej wiadomości. */
interface SessionLedger {
  costUsd: number;
  turns: number;
}

type SessionEffect = Extract<CommandEffect, { kind: "resume" | "fork" | "branch" | "rewind" | "rename" }>;

function noSessions(): string {
  return t("slash.no_sessions");
}

/**
 * Buduje migawkę stanu sesji przekazywaną poleceniu ukośnikowemu jako kontekst wykonania.
 *
 * @param host Host sesji terminala, z którego odczytywany jest stan Code CLI oraz rejestr poleceń.
 * @returns Kontekst polecenia obejmujący między innymi model, tryb uprawnień, narzędzia, serwery MCP, wykaz stylów odpowiedzi oraz miary kontekstu rozmowy.
 */
function snapshot(host: SlashHost): CommandContext {
  const tools = host.engine.toolNames;
  // Dla serwerów MCP skonfigurowanych stan i liczbę narzędzi wylicza się z prefiksu mcp__<serwer>__.
  const mcpServersConfigured = host.engine.programs.servers.map((server) => {
    const toolCount = tools.filter((tool) => tool.startsWith("mcp__" + server.name + "__")).length;
    return { name: server.name, status: server.status, ...(toolCount > 0 ? { toolCount } : {}) };
  });
  const report = host.engine.context();
  return {
    model: host.engine.model,
    permissionMode: host.permissions?.mode() ?? host.permissionMode ?? "default",
    cwd: host.cwd,
    sessionId: host.engine.session.id,
    danacoVersion: host.version,
    protocolVersion: "",
    tools,
    skills: host.engine.skills,
    slashCommands: host.registry.list().map((command) => command.name),
    mcpServers: host.engine.programs.servers.map((server) => ({ name: server.name, status: server.status })),
    memoryFiles: host.engine.instructions.files().map((file) => file.path),
    hooks: [],
    mcpServersConfigured,
    skillsManaged: host.engine.skills.map((name) => ({ name })),
    models: [],
    costUsd: host.ledger?.costUsd ?? 0,
    turns: host.ledger?.turns ?? 0,
    contextTokens: report.usedTokens,
    contextLimit: report.contextWindow,
    context: contextSnapshot(report),
    cache: host.engine.cache?.(),
    outputStyles: host.engine.outputStyles?.(),
  };
}

/** Funkcja realizuje efekty sektora uprawnień: zmianę trybu z kontrolą dostępności, wyjście z planu i katalog roboczy. */
function applyPermissionEffect(host: SlashHost, effect: CommandEffect): SlashOutcome | undefined {
  const permissions = host.permissions;
  if (permissions === undefined) return undefined;
  const recorded = (mode: string): string => {
    host.engine.record?.({ type: "permission-mode", permissionMode: mode });
    return mode;
  };
  if (effect.kind === "setPermissionMode") {
    const changed = permissions.setMode(effect.mode);
    return { kind: "text", text: changed.ok ? t("slash.permission_mode_set", { mode: recorded(changed.value) }) : t("slash.permission_mode_unchanged", { message: changed.error.message }) };
  }
  if (effect.kind === "toggle" && effect.feature === "plan") return { kind: "text", text: t("slash.permission_mode_set", { mode: recorded(permissions.leavePlan()) }) };
  if (effect.kind !== "addDir") return undefined;
  const added = permissions.addDirectory(effect.path);
  if (added.ok) void host.engine.instructions.addDirectory(added.value.path);
  return { kind: "text", text: added.ok ? t("slash.directory_added", { path: added.value.path }) : t("slash.directory_not_added", { message: added.error.message }) };
}

function switchOutcome(outcome: SwitchOutcome): SlashOutcome {
  if (outcome.open === undefined) return { kind: "text", text: outcome.text };
  return { kind: "switch", sessionId: outcome.open.sessionId, text: outcome.text, ...(outcome.open.title === undefined ? {} : { title: outcome.open.title }) };
}

/** Funkcja realizuje przewinięcie w terminalu: podgląd plików, pytanie tak/nie i wypełnienie wiersza treścią odciętej tury. */
async function rewindOutcome(host: SlashHost, effect: Extract<CommandEffect, { kind: "rewind" }>): Promise<SlashOutcome> {
  const rewind = host.engine.rewind;
  if (rewind === undefined) return { kind: "text", text: noSessions() };
  if (effect.turn === undefined) return { kind: "text", text: await rewind.list() };
  const mode = effect.mode ?? "both";
  const preview = mode === "conversation" ? undefined : await rewind.preview(effect.turn);
  if (preview !== undefined && !preview.ok) return { kind: "text", text: t("slash.rewind_impossible", { message: preview.text }) };
  const question = (preview === undefined ? "" : preview.text + "\n") + t("slash.rewind_question", { turn: String(effect.turn) });
  if (host.confirm !== undefined && !(await host.confirm(question))) return { kind: "text", text: t("slash.rewind_cancelled") };
  const outcome = await rewind.turn(effect.turn, mode);
  return outcome.prefill === undefined ? { kind: "text", text: outcome.text } : { kind: "prefill", text: outcome.text, prefill: outcome.prefill };
}

async function applySessionEffect(host: SlashHost, effect: SessionEffect): Promise<SlashOutcome> {
  if (effect.kind === "rewind") return rewindOutcome(host, effect);
  if (effect.kind === "rename") {
    host.engine.record?.({ type: "custom-title", customTitle: effect.title, source: "user" });
    return { kind: "none" };
  }
  const sessions = host.sessions;
  const current = host.engine.session.id;
  if (sessions === undefined) return { kind: "text", text: noSessions() };
  if (effect.kind === "resume") return switchOutcome(resumeSwitch(sessions, current, effect.sessionId));
  if (effect.kind === "fork") return switchOutcome(await forkSwitch(sessions, current, effect.prompt));
  return switchOutcome(await branchSwitch(sessions, current, effect.title));
}

function isSessionEffect(effect: CommandEffect): effect is SessionEffect {
  return effect.kind === "resume" || effect.kind === "fork" || effect.kind === "branch" || effect.kind === "rewind" || effect.kind === "rename";
}

/** Efekty kontekstu: okno autokompakcji sesji i kompakcja na żądanie, którą host terminala wykonuje jak turę. */
function applyContextEffect(host: SlashHost, effect: CommandEffect): SlashOutcome | undefined {
  if (effect.kind === "setAutoCompact") return { kind: "text", text: host.engine.setAutoCompact(effect.tokens) };
  return effect.kind === "compact" ? { kind: "compact", instructions: effect.instructions } : undefined;
}

/** Efekt możliwy w terminalu zmienia stan hosta; pozostałe zwracają komunikat o braku obsługi. */
async function applyEffect(host: SlashHost, effect: CommandEffect | undefined): Promise<SlashOutcome | undefined> {
  if (!effect || effect.kind === "none") return undefined;
  if (isSessionEffect(effect)) return applySessionEffect(host, effect);
  const permitted = applyPermissionEffect(host, effect) ?? applyContextEffect(host, effect);
  if (permitted !== undefined) return permitted;
  if (effect.kind === "quit") return { kind: "quit" };
  if (effect.kind === "clear") return { kind: "clear", text: "" };
  const panel = workPanelAction(effect);
  if (panel !== undefined) return { kind: "text", text: sessionWorkPanel(host.engine.session.dir, panel, Date.now()).text };
  if (effect.kind === "operatorTool") return { kind: "text", text: host.operator?.command(effect).text ?? t("slash.no_operator") };
  if (effect.kind === "setCwd") {
    void host.engine.instructions.setCwd(effect.path);
    return { kind: "text", text: t("slash.instructions_follow", { path: resolve(host.engine.instructions.cwd(), effect.path) }) };
  }
  if (effect.kind === "setModel") {
    host.engine.setModel(effect.model);
    return { kind: "text", text: t("slash.model_set", { model: effect.model }) };
  }
  if (effect.kind === "sendPrompt") return { kind: "prompt", text: effect.prompt };
  if (effect.kind === "reload") {
    if (effect.target === "plugins") return { kind: "text", text: host.engine.reloadPlugins() };
    if (effect.target === "skills") return { kind: "text", text: host.engine.reloadSkills() };
    return { kind: "text", text: t("slash.reload_unknown", { target: effect.target }) };
  }
  // Styl odpowiedzi: zapis wyboru i przebudowa aktywnego stylu po stronie sesji Code CLI.
  if (effect.kind === "setOutputStyle") return { kind: "text", text: host.engine.setOutputStyle(effect.style) };
  return { kind: "text", text: t("slash.effect_unsupported", { effect: effect.kind }) };
}

/** Działania `/memory` i `/pause-memory` wykonuje magazyn pamięci sesji. */
async function applyMemoryEffect(host: SlashHost, effect: CommandEffect | undefined): Promise<SlashOutcome | undefined> {
  const action = memoryActionOf(effect);
  return action === undefined ? undefined : { kind: "text", text: await host.engine.memory.run(action) };
}

/**
 * Rozpoznaje i wykonuje polecenie ukośnikowe w sesji terminala oraz składa jego wynik.
 *
 * @param host Host sesji terminala realizujący efekty polecenia.
 * @param line Wiersz wejścia wprowadzony przez Operatora.
 * @returns Wynik wykonania polecenia albo wartość undefined, gdy wiersz nie jest znanym poleceniem i trafia do modelu jako zwykła wiadomość.
 */
async function runSlash(host: SlashHost, line: string): Promise<SlashOutcome | undefined> {
  if (!line.trimStart().startsWith("/")) return undefined;
  const parsed = host.registry.parse(line);
  if (!parsed) return undefined;
  const result = await parsed.command.run(parsed.args, snapshot(host));
  if (parsed.command.kind === "prompt") return { kind: "prompt", text: result.text };
  const effect = (await applyMemoryEffect(host, result.effect)) ?? (await applyEffect(host, result.effect));
  if (effect?.kind === "quit" || effect?.kind === "prompt" || effect?.kind === "compact") return effect;
  const shown = effect?.kind === "text" || effect?.kind === "switch" || effect?.kind === "clear" || effect?.kind === "prefill" ? effect.text : "";
  const text = [result.text, shown].filter((part) => part !== "").join("\n");
  if (effect?.kind === "switch" || effect?.kind === "clear" || effect?.kind === "prefill") return { ...effect, text };
  return text === "" ? { kind: "none" } : { kind: "text", text };
}

export { runSlash, snapshot };
export type { SessionLedger, SlashHost, SlashOutcome, SlashRegistry };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
