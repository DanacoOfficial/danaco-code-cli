// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wspólny narzędzi zadań. Odpowiada za odczyt argumentów (liczba, przełącznik, wybór,
// tekst), identyfikatory z `taskId` i `ids`, ścieżkę pliku stanu, fabrykę magazynu, etag,
// wiersze ostrzeżeń, bramkę uprawnień i wspólne kształty schematu wejścia.

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ToolError } from "../tool.ts";
import type { JsonSchemaProperty, SideEffects, ToolContext } from "../tool.ts";
import { writeBoard } from "./board.ts";
import { CursorStore } from "./cursors.ts";
import { readTasksSettings } from "./settings.ts";
import type { TasksSettings } from "./settings.ts";
import { TaskStore } from "./store.ts";
import { cleanIdList } from "./validation.ts";

// --- Argumenty ---
/** Liczba całkowita z pola; napis cyfrowy (z minusem) jest przyjmowany; poza zakresem to błąd. */
function integerArgument(arg: Record<string, unknown>, name: string, fallback: number, low: number, high: number): number {
  let value = arg[name] ?? fallback;
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) value = Number(value.trim());
  if (typeof value !== "number" || !Number.isInteger(value)) throw new ToolError("invalid_argument", "Field " + name + " must be an integer from " + low + " to " + high + ".");
  if (value < low || value > high) throw new ToolError("invalid_argument", "Field " + name + " must be within the range from " + low + " to " + high + "; " + value + " given.");
  return value;
}

/** Przełącznik z pola (także napisy `true` i `false`); brak daje wartość domyślną. */
function booleanArgument(arg: Record<string, unknown>, name: string, fallback: boolean): boolean {
  const value = arg[name] ?? fallback;
  if (typeof value === "string" && ["true", "false"].includes(value.trim().toLowerCase())) return value.trim().toLowerCase() === "true";
  if (typeof value !== "boolean") throw new ToolError("invalid_argument", "Field " + name + " must be true or false.");
  return value;
}

/** Przełącznik opcjonalny: brak albo `null` daje `null`. */
function optionalBoolean(arg: Record<string, unknown>, name: string): boolean | null {
  if (arg[name] === undefined || arg[name] === null) return null;
  return booleanArgument(arg, name, false);
}

/** Wartość z listy; brak i pusty napis dają wartość domyślną. */
function choiceArgument(arg: Record<string, unknown>, name: string, allowed: readonly string[], fallback: string): string {
  const value = arg[name] ?? fallback;
  if (value === null || value === "") return fallback;
  if (typeof value !== "string" || !allowed.includes(value)) throw new ToolError("invalid_argument", "Field " + name + " accepts only: " + allowed.join(", ") + "; " + JSON.stringify(value) + " given.");
  return value;
}

/** Tekst z pola po przycięciu; brak daje pusty napis; inny typ to błąd. */
function textArgument(arg: Record<string, unknown>, name: string): string {
  const value = arg[name];
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new ToolError("invalid_argument", "Field " + name + " must be a string.");
  return value.trim();
}

/** Numery zadań z `taskId` i `ids`; brak `taskId` to błąd z przykładem. */
function taskIds(arg: Record<string, unknown>, settings: TasksSettings): string[] {
  if (arg["taskId"] === undefined || arg["taskId"] === null || arg["taskId"] === "") throw new ToolError("invalid_argument", "Field taskId is required.", 'Example: taskId="3".');
  const extra = arg["ids"] ?? [];
  return cleanIdList([arg["taskId"], ...(Array.isArray(extra) ? extra : [extra])], "taskId", settings);
}

// --- Ścieżki i fabryka magazynu ---
/** Identyfikator sesji bezpieczny jako nazwa pliku: znaki spoza `[A-Za-z0-9._-]` → `_`. */
function safeSession(session: string, max: number): string {
  const cleaned = session.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, max).replace(/^\.+|\.+$/g, "");
  return cleaned || "no-session";
}

/** Katalog plików stanu: `DIR` z ustawień albo `<katalog sesji>/tasks`. */
function tasksDir(ctx: ToolContext, settings: TasksSettings): string {
  return settings.DIR ? settings.DIR : join(ctx.session.dir, "tasks");
}

/** Ścieżka pliku stanu sesji. */
function storePath(ctx: ToolContext, settings: TasksSettings): string {
  return join(tasksDir(ctx, settings), safeSession(ctx.session.id, settings.SESSION_NAME_MAX) + ".json");
}

/**
 * Katalog kopii Code CLI albo `undefined`, gdy kopia wyłączona, brak katalogu bazowego lub sesji.
 * Katalog bazowy to `NATIVE_DIR`, a bez niego `$DANACO_CONFIG_DIR/tasks` ze środowiska kontekstu.
 */
function nativeDir(ctx: ToolContext, settings: TasksSettings): string | undefined {
  if (!settings.NATIVE_SYNC || !ctx.session.id) return undefined;
  const configDir = ctx.env["DANACO_CONFIG_DIR"];
  const base = settings.NATIVE_DIR || (configDir ? join(configDir, "tasks") : "");
  return base ? join(base, ctx.session.id) : undefined;
}

/** Magazyn zadań sesji z hakiem zapisu tablicy. */
function makeStore(ctx: ToolContext, settings: TasksSettings): TaskStore {
  const native = nativeDir(ctx, settings);
  return new TaskStore({
    path: storePath(ctx, settings),
    settings,
    clock: ctx.clock,
    ...(native ? { native } : {}),
    onChange: (state) => writeBoard(ctx, settings, state),
  });
}

/** Ustawienia podsystemu dla wywołania, czytane ze środowiska kontekstu. */
function settingsFor(ctx: ToolContext): TasksSettings {
  return readTasksSettings(ctx.env);
}

// --- Etag, ostrzeżenia, kursory ---
/** Skrót treści o długości `ETAG_LEN` (4–64) znaków szesnastkowych SHA-256. */
function etag(content: string, settings: TasksSettings): string {
  return createHash("sha256").update(content, "utf8").digest("hex").slice(0, Math.max(4, Math.min(64, settings.ETAG_LEN)));
}

/** Wiersze `warn: …` przycięte do `WARN_CLIP` znaków. */
function warnLines(warnings: string[], settings: TasksSettings): string[] {
  return warnings.map((text) => "warn: " + text.slice(0, settings.WARN_CLIP));
}

/** Magazyny kursorów na zegar (jeden na proces i zegar). */
const cursorStores = new WeakMap<object, CursorStore>();

/** Magazyn kursorów dla zegara kontekstu; powstaje przy pierwszym użyciu. */
function cursorStore(ctx: ToolContext, settings: TasksSettings): CursorStore {
  let store = cursorStores.get(ctx.clock);
  if (!store) {
    store = new CursorStore(ctx.clock, settings.CURSOR_TTL_S, settings.CURSOR_MAX);
    cursorStores.set(ctx.clock, store);
  }
  return store;
}

// --- Uprawnienia ---
/** Pyta bramkę uprawnień; odmowa i pytanie są błędami narzędzia, zgoda przepuszcza. */
async function requirePermission(ctx: ToolContext, tool: string, sideEffects: SideEffects, input: Record<string, unknown>, target: string): Promise<void> {
  const decision = await ctx.permission({ tool, sideEffects, input, target });
  if (decision.behavior === "deny") throw new ToolError("permission_denied", decision.reason ?? "The operator denied the " + tool + " action.");
  if (decision.behavior === "ask") throw new ToolError("permission_required", decision.reason ?? "The " + tool + " action requires operator confirmation.", "Repeat the call after the operator confirms.");
}

// --- Wspólne kształty schematu wejścia ---
/** Pole tekstowe schematu. */
function textProperty(description: string, extra: Partial<JsonSchemaProperty> = {}): JsonSchemaProperty {
  return { type: "string", description, ...extra };
}

/** Pole listy identyfikatorów (napisy) schematu. */
function idListProperty(description: string): JsonSchemaProperty {
  return { type: "array", items: { type: "string" }, description };
}

/** Czy ścieżka istnieje (pomocnicze dla kopii tablicy). */
function pathExists(path: string): boolean {
  return existsSync(path);
}

export { integerArgument, booleanArgument, optionalBoolean, choiceArgument, textArgument, taskIds, safeSession, tasksDir, storePath, nativeDir, makeStore, settingsFor, etag, warnLines, cursorStore, requirePermission, textProperty, idListProperty, pathExists };
