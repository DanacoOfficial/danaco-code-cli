// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Narzędzia MemoryList, MemoryRead i MemoryWrite: trwała pamięć plikowa modelu w nazwanych
// magazynach (personal, project) z optymistyczną kontrolą wersji. Narzędzia walidują wejście i
// zlecają operacje portowi magazynu (oparty na sektorze pamięci), który wstrzykuje integrator.

import { keyValue, markdown, panel, viewModel } from "../../view/index.ts";
import type { KeyValueEntry, ViewNode } from "../../view/index.ts";
import { ToolError } from "../tool.ts";
import type { JsonSchemaObject, ToolContext, ToolDefinition, ToolResult } from "../tool.ts";

const MEMORY_LIST = "MemoryList";
const MEMORY_READ = "MemoryRead";
const MEMORY_WRITE = "MemoryWrite";

/** Rodzaj magazynu pamięci zgodny z referencją. */
type StoreKind = "personal" | "project";

/** Opis magazynu w wyniku MemoryList. */
interface MemoryStoreInfo {
  readonly id: string;
  readonly description: string;
  readonly writable: boolean;
  readonly index: string;
}

/** Pozycja wykazu: ścieżka wpisu i jego metadane. */
interface MemoryListEntry {
  readonly path: string;
  readonly bytes?: number;
  readonly updatedAt?: string;
}

/** Wynik wykazu wpisów pamięci. */
interface MemoryListResult {
  readonly outcome: "ok" | "refused" | "failed";
  readonly storeKind?: StoreKind;
  readonly entries?: readonly MemoryListEntry[];
  readonly remaining?: number;
  readonly stores?: readonly MemoryStoreInfo[];
  readonly reason?: string;
  readonly message?: string;
}

/** Wynik odczytu wpisu pamięci. */
interface MemoryReadResult {
  readonly outcome: "ok" | "not_found" | "refused" | "failed";
  readonly path: string;
  readonly storeKind?: StoreKind;
  readonly content?: string;
  readonly updatedAt?: string;
  readonly version?: string;
  readonly reason?: string;
  readonly message?: string;
}

/** Wynik zapisu wpisu pamięci; konflikt niesie bieżącą wersję i treść. */
interface MemoryWriteResult {
  readonly outcome: "ok" | "conflict" | "missing" | "refused" | "failed";
  readonly path: string;
  readonly storeKind?: StoreKind;
  readonly version?: string;
  readonly bytes?: number;
  readonly op?: "created" | "updated";
  readonly currentVersion?: string;
  readonly currentContent?: string;
  readonly reason?: string;
  readonly message?: string;
}

/** Port magazynu pamięci: wykaz, odczyt i zapis. */
interface MemoryBackend {
  list(input: { store?: string; pathPrefix?: string; cursor?: string }, context: ToolContext): Promise<MemoryListResult>;
  read(input: { store: string; path: string }, context: ToolContext): Promise<MemoryReadResult>;
  write(input: { store: string; path: string; content: string; ifVersion: string }, context: ToolContext): Promise<MemoryWriteResult>;
}

/** Zależności narzędzi; `backend` wstrzykuje integrator. */
interface MemoryToolsDeps {
  backend?: MemoryBackend;
}

const LIST_DESCRIPTION = `Zwraca wykaz dostępnych magazynów pamięci albo wpisów w jednym magazynie.

# Instrukcje
- Bez store wynik zawiera listę magazynów (stores) z opisem i prawem zapisu.
- store zawęża wynik do wpisów jednego magazynu; path_prefix ogranicza je do ścieżek z danym przedrostkiem.
- cursor pobiera kolejną stronę wyników, gdy poprzednie wywołanie zgłosiło pozostałe wpisy (remaining).

NIE należy używać do odczytu treści wpisu; służy do tego MemoryRead.

Przykład: store „project”, path_prefix „decisions/”.`;

const READ_DESCRIPTION = `Odczytuje treść jednego wpisu pamięci wskazanego magazynem i ścieżką.

# Instrukcje
- store i path są obowiązkowe; path to ścieżka wpisu w magazynie (bez „.” i „..”).
- Wynik zawiera treść (content) i wersję (version) do późniejszego zapisu warunkowego.
- Brak wpisu zwraca outcome „not_found”.

NIE należy używać do wykazu wpisów; służy do tego MemoryList.

Przykład: store „project”, path „decisions/api.md”.`;

const WRITE_DESCRIPTION = `Zapisuje treść wpisu pamięci z optymistyczną kontrolą wersji.

# Instrukcje
- store, path, content i if_version są obowiązkowe.
- if_version to wersja z ostatniego odczytu; dla nowego wpisu podaje się pusty napis.
- Gdy bieżąca wersja wpisu nie odpowiada if_version, wynik ma outcome „conflict” z bieżącą wersją i treścią; wtedy odczytaj wpis ponownie i powtórz zapis.

NIE należy zapisywać sekretów ani treści, którą można trzymać w plikach projektu.

Przykład: store „project”, path „decisions/api.md”, content „...”, if_version „7”.`;

/** Schemat wejścia MemoryList. */
const LIST_SCHEMA: JsonSchemaObject = {
  type: "object",
  properties: {
    store: { type: "string", description: "Magazyn pamięci do zawężenia (personal, project). Domyślnie wykaz magazynów." },
    path_prefix: { type: "string", description: "Przedrostek ścieżki ograniczający wpisy. Domyślnie brak." },
    cursor: { type: "string", description: "Kursor kolejnej strony wyników. Domyślnie od początku." },
  },
  additionalProperties: false,
};

/** Schemat wejścia MemoryRead. */
const READ_SCHEMA: JsonSchemaObject = {
  type: "object",
  properties: {
    store: { type: "string", description: "Magazyn pamięci wpisu. Domyślnie brak (wymagane)." },
    path: { type: "string", description: "Ścieżka wpisu w magazynie. Domyślnie brak (wymagane)." },
  },
  required: ["store", "path"],
  additionalProperties: false,
};

/** Schemat wejścia MemoryWrite. */
const WRITE_SCHEMA: JsonSchemaObject = {
  type: "object",
  properties: {
    store: { type: "string", description: "Magazyn pamięci wpisu. Domyślnie brak (wymagane)." },
    path: { type: "string", description: "Ścieżka wpisu w magazynie. Domyślnie brak (wymagane)." },
    content: { type: "string", description: "Treść wpisu do zapisania. Domyślnie brak (wymagane)." },
    if_version: { type: "string", description: "Wersja z ostatniego odczytu; pusty napis dla nowego wpisu. Domyślnie brak (wymagane)." },
  },
  required: ["store", "path", "content", "if_version"],
  additionalProperties: false,
};

/** Przycięty napis albo pusty napis dla braku wartości. */
function textOf(value: unknown): string {
  return value === undefined || value === null ? "" : String(value).trim();
}

/** Zgłasza błąd braku magazynu pamięci. */
function requireBackend(deps: MemoryToolsDeps): MemoryBackend {
  if (deps.backend === undefined) throw new ToolError("unavailable", "Memory store is not available in this session.");
  return deps.backend;
}

/** Pyta bramkę o zgodę na zapis; odmowa i pytanie bez zgody kończą się błędem. */
async function requireWritePermission(context: ToolContext, input: Record<string, unknown>, target: string): Promise<void> {
  const decision = await context.permission({ tool: MEMORY_WRITE, sideEffects: "write", input, target });
  if (decision.behavior === "deny") throw new ToolError("permission_denied", decision.reason ?? "Permission denied for " + MEMORY_WRITE + ".");
  if (decision.behavior === "ask") throw new ToolError("permission_required", decision.reason ?? "Operator approval is required for " + MEMORY_WRITE + ".", "Ask the operator to approve the action.");
}

/** Tekst wykazu: magazyny albo wpisy. */
function listText(result: MemoryListResult): string {
  if (result.stores !== undefined && result.stores.length > 0)
    return result.stores.map((store) => "- " + store.id + (store.writable ? " (rw)" : " (ro)") + " — " + store.description).join("\n");
  const entries = result.entries ?? [];
  if (entries.length === 0) return "No memory entries.";
  const lines = entries.map((entry) => "- " + entry.path + (entry.bytes !== undefined ? " (" + entry.bytes + " B)" : ""));
  return lines.join("\n") + (result.remaining !== undefined && result.remaining > 0 ? "\n… " + result.remaining + " more (use cursor)" : "");
}

/** Widok wykazu pamięci. */
function listView(result: MemoryListResult): ViewNode {
  return { ...panel(MEMORY_LIST), children: [markdown(listText(result))] };
}

/** Widok odczytu albo zapisu z par klucz–wartość. */
function kvView(title: string, entries: KeyValueEntry[]): ViewNode {
  return { ...panel(title), children: [keyValue(entries)] };
}

/** Tworzy definicję narzędzia MemoryList. */
function createMemoryListTool(deps: MemoryToolsDeps = {}): ToolDefinition {
  return {
    name: MEMORY_LIST,
    title: "Wykaz pamięci",
    description: LIST_DESCRIPTION,
    inputSchema: LIST_SCHEMA,
    sideEffects: "read",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async run(input, context): Promise<ToolResult> {
      const backend = requireBackend(deps);
      const store = textOf(input["store"]);
      const pathPrefix = textOf(input["path_prefix"]);
      const cursor = textOf(input["cursor"]);
      const result = await backend.list({ ...(store !== "" ? { store } : {}), ...(pathPrefix !== "" ? { pathPrefix } : {}), ...(cursor !== "" ? { cursor } : {}) }, context);
      const text = listText(result);
      return { view: viewModel(listView(result)), data: result, text, ...(result.outcome !== "ok" ? { isError: true } : {}) };
    },
  };
}

/** Tworzy definicję narzędzia MemoryRead. */
function createMemoryReadTool(deps: MemoryToolsDeps = {}): ToolDefinition {
  return {
    name: MEMORY_READ,
    title: "Odczyt pamięci",
    description: READ_DESCRIPTION,
    inputSchema: READ_SCHEMA,
    sideEffects: "read",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async run(input, context): Promise<ToolResult> {
      const backend = requireBackend(deps);
      const store = textOf(input["store"]);
      const path = textOf(input["path"]);
      if (store === "") throw new ToolError("invalid_argument", "Field store is required.");
      if (path === "") throw new ToolError("invalid_argument", "Field path is required.");
      const result = await backend.read({ store, path }, context);
      const entries: KeyValueEntry[] = [{ key: "outcome", value: result.outcome }, { key: "path", value: result.path }];
      if (result.version !== undefined) entries.push({ key: "version", value: result.version });
      const text = result.outcome === "ok" ? result.content ?? "" : (result.message ?? result.outcome);
      const view = result.outcome === "ok" && result.content !== undefined ? { ...panel(MEMORY_READ + ": " + result.path), children: [markdown(result.content)] } : kvView(MEMORY_READ, entries);
      return { view: viewModel(view), data: result, text, ...(result.outcome !== "ok" ? { isError: true } : {}) };
    },
  };
}

/** Tworzy definicję narzędzia MemoryWrite. */
function createMemoryWriteTool(deps: MemoryToolsDeps = {}): ToolDefinition {
  return {
    name: MEMORY_WRITE,
    title: "Zapis pamięci",
    description: WRITE_DESCRIPTION,
    inputSchema: WRITE_SCHEMA,
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(input, context): Promise<ToolResult> {
      const backend = requireBackend(deps);
      const store = textOf(input["store"]);
      const path = textOf(input["path"]);
      if (store === "") throw new ToolError("invalid_argument", "Field store is required.");
      if (path === "") throw new ToolError("invalid_argument", "Field path is required.");
      if (typeof input["content"] !== "string") throw new ToolError("invalid_argument", "Field content must be a string.");
      if (typeof input["if_version"] !== "string") throw new ToolError("invalid_argument", "Field if_version must be a string.");
      await requireWritePermission(context, input, store + "/" + path);
      const result = await backend.write({ store, path, content: input["content"], ifVersion: input["if_version"] }, context);
      const entries: KeyValueEntry[] = [{ key: "outcome", value: result.outcome }, { key: "path", value: result.path }];
      if (result.op !== undefined) entries.push({ key: "op", value: result.op });
      if (result.version !== undefined) entries.push({ key: "version", value: result.version });
      if (result.currentVersion !== undefined) entries.push({ key: "currentVersion", value: result.currentVersion });
      const text = result.outcome === "ok" ? MEMORY_WRITE + ": " + (result.op ?? "wrote") + " " + result.path + " (version " + (result.version ?? "?") + ")" : (result.message ?? result.outcome);
      return { view: viewModel(kvView(MEMORY_WRITE, entries)), data: result, text, ...(result.outcome !== "ok" ? { isError: true } : {}) };
    },
  };
}

const MEMORY_TOOLS: readonly ToolDefinition[] = [createMemoryListTool(), createMemoryReadTool(), createMemoryWriteTool()];

export { MEMORY_LIST, MEMORY_READ, MEMORY_WRITE, LIST_SCHEMA, READ_SCHEMA, WRITE_SCHEMA, createMemoryListTool, createMemoryReadTool, createMemoryWriteTool, MEMORY_TOOLS };
export type { StoreKind, MemoryStoreInfo, MemoryListEntry, MemoryListResult, MemoryReadResult, MemoryWriteResult, MemoryBackend, MemoryToolsDeps };
