// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Pomoc testów podsystemu zadań: katalogi tymczasowe, zegar stały, kontekst narzędzia,
// wywołanie przez rejestr i odczyt pliku stanu.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveConfig } from "../../../src/config/index.ts";
import type { EnvSource } from "../../../src/config/index.ts";
import type { Clock } from "../../../src/shared/index.ts";
import { ToolRegistry } from "../../../src/tools/tool.ts";
import type { PermissionDecision, ToolContext, ToolResult } from "../../../src/tools/tool.ts";
import { registerTasks } from "../../../src/tools/tasks/index.ts";
import { readTasksSettings } from "../../../src/tools/tasks/settings.ts";
import type { TasksSettings } from "../../../src/tools/tasks/settings.ts";
import { TaskStore } from "../../../src/tools/tasks/store.ts";
import type { ViewModel } from "../../../src/view/index.ts";

/** Chwila testów w sekundach epoki: 2026-10-26T07:33:20Z. */
const NOW = 1_793_000_000;
/** Chwila testów jako tekst ISO. */
const NOW_ISO = "2026-10-26T07:33:20Z";

/** Zegar o stałym czasie ściennym (zmiennym przez pole `seconds`) i prawdziwym odliczaniu. */
function fixedClock(seconds = NOW): Clock & { seconds: number } {
  const clock = {
    seconds,
    now: () => clock.seconds * 1000,
    monotonicNow: () => performance.now(),
    setTimeout(callback: () => void, ms: number) {
      const timer = setTimeout(callback, ms);
      return () => clearTimeout(timer);
    },
  };
  return clock;
}

/** Katalog tymczasowy testu. */
function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "danaco-tasks-"));
}

/** Usuwa katalog tymczasowy. */
function cleanup(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

/** Ustawienia z domyślnymi wartościami i nadpisaniami ze zmiennych. */
function settings(env: EnvSource = {}): TasksSettings {
  return readTasksSettings(env);
}

/** Magazyn w podanym katalogu z zegarem stałym. */
function makeStore(dir: string, clock: Clock = fixedClock(), extra: Partial<ConstructorParameters<typeof TaskStore>[0]> = {}): TaskStore {
  return new TaskStore({ path: join(dir, "state", "s.json"), settings: settings(), clock, ...extra });
}

/** Kontekst narzędzia z sesją w katalogu tymczasowym, jawnym środowiskiem i bramką zgody. */
function makeContext(dir: string, options: { clock?: Clock; session?: string; env?: EnvSource; permission?: () => Promise<PermissionDecision>; emit?: (view: ViewModel) => void } = {}): ToolContext {
  return {
    config: resolveConfig({}),
    env: { ...(options.env ?? {}) },
    clock: options.clock ?? fixedClock(),
    signal: new AbortController().signal,
    cwd: dir,
    session: { dir: join(dir, "session"), id: options.session ?? "sess-tasks" },
    emit: options.emit ?? (() => {}),
    permission: options.permission ?? (async () => ({ behavior: "allow" })),
  };
}

/** Rejestr z narzędziami zadań. */
function registry(): ToolRegistry {
  const reg = new ToolRegistry();
  registerTasks(reg);
  return reg;
}

/** Wywołuje narzędzie przez rejestr i zwraca wynik z tekstem albo rzuca błąd narzędzia. */
async function call(reg: ToolRegistry, ctx: ToolContext, name: string, input: Record<string, unknown> = {}): Promise<ToolResult & { text: string }> {
  const result = await reg.call(name, input, ctx);
  if (!result.ok) throw result.error;
  return { ...result.value, text: result.value.text ?? "" };
}

/** Wywołuje narzędzie i zwraca błąd narzędzia (test oczekuje niepowodzenia). */
async function failure(reg: ToolRegistry, ctx: ToolContext, name: string, input: Record<string, unknown> = {}): Promise<{ code: string; message: string; hint: string }> {
  const result = await reg.call(name, input, ctx);
  if (result.ok) throw new Error("expected failure of " + name);
  return result.error;
}

/** Plik stanu sesji kontekstu. */
function stateFile(ctx: ToolContext): string {
  return join(ctx.session.dir, "tasks", ctx.session.id + ".json");
}

/** Wczytany stan sesji. */
function readState(ctx: ToolContext): { rev: number; next_id: number; tasks: Record<string, Record<string, unknown>> } {
  return JSON.parse(readFileSync(stateFile(ctx), "utf8"));
}

/** Ustawia zmienne w środowisku kontekstu na czas funkcji i przywraca poprzednie wartości. */
async function withEnv<T>(ctx: ToolContext, values: EnvSource, fn: () => Promise<T>): Promise<T> {
  const previous: EnvSource = {};
  for (const [key, value] of Object.entries(values)) {
    previous[key] = ctx.env[key];
    if (value === undefined) delete ctx.env[key];
    else ctx.env[key] = value;
  }
  try {
    return await fn();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete ctx.env[key];
      else ctx.env[key] = value;
    }
  }
}

export { NOW, NOW_ISO, fixedClock, tempDir, cleanup, settings, makeStore, makeContext, registry, call, failure, stateFile, readState, withEnv };
