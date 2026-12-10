// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/workspace/memory.ts
// Responsibility:   Narzędzia pamięci modelu: MemoryList, MemoryRead, MemoryWrite i MemoryForget na pamięci automatycznej sesji (zakresy project, user, session).
// Dependencies:     moduły tool, ports, tools/conversation/common.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { ToolError } from "../tool.ts";
import type { ToolDefinition } from "../tool.ts";
import { conversationResult, enumField, textField } from "../conversation/common.ts";
import type { MemoryItem, MemoryPort, WorkspacePorts } from "./ports.ts";

const MEMORY_LIST = "MemoryList";
const MEMORY_READ = "MemoryRead";
const MEMORY_WRITE = "MemoryWrite";
const MEMORY_FORGET = "MemoryForget";
const SCOPES = ["project", "user", "session"] as const;
const LIST_SCOPES = ["all", ...SCOPES] as const;

function port(ports: WorkspacePorts): MemoryPort {
  if (ports.memory === undefined) throw new ToolError("unavailable", "Memory is not available in this session.");
  return ports.memory;
}

function firstLine(text: string): string {
  const line = text.split("\n")[0] ?? "";
  return line.length > 120 ? line.slice(0, 119) + "…" : line;
}

function matches(item: MemoryItem, query: string): boolean {
  if (query === "") return true;
  const haystack = (item.id + "\n" + item.kind + "\n" + item.text).toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== "")
    .every((word) => haystack.includes(word));
}

function createMemoryListTool(ports: WorkspacePorts): ToolDefinition {
  return {
    name: MEMORY_LIST,
    title: "Wykaz pamięci",
    description:
      "Zwraca wpisy pamięci trwałej (projekt, użytkownik, sesja) z identyfikatorem, rodzajem i pierwszym wierszem treści.\n\n" +
      "# Instrukcje\n" +
      "- scope: all (domyślnie), project, user albo session; query zawęża do wpisów zawierających wszystkie słowa.\n" +
      "- Pełną treść wpisu zwraca MemoryRead.\n\n" +
      "NIE należy używać do przeszukiwania plików projektu.\n\n" +
      "Przykład: scope „project”, query „testy”.",
    inputSchema: {
      type: "object",
      properties: {
        scope: { type: "string", enum: [...LIST_SCOPES], description: "Zakres. Domyślnie all." },
        query: { type: "string", description: "Słowa do wyszukania. Domyślnie brak." },
      },
      additionalProperties: false,
    },
    sideEffects: "read",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async run(input) {
      const memory = port(ports);
      const scope = enumField(input, "scope", LIST_SCOPES, "all");
      const query = textField(input, "query", { max: 200 });
      const items = memory.entries().filter((item) => (scope === "all" || item.scope === scope) && matches(item, query));
      const dirs = memory.directories();
      const header = "Pamięć: tryb " + memory.mode() + "; katalog projektu " + dirs.project + "; katalog użytkownika " + dirs.user + ".";
      const text = header + "\n" + (items.length === 0 ? "Brak wpisów." : items.map((item) => "- " + item.id + " [" + item.kind + "]" + (item.pinned ? " (przypięty)" : "") + " — " + firstLine(item.text)).join("\n"));
      return conversationResult(MEMORY_LIST, [{ key: "tryb", value: memory.mode() }, { key: "wpisy", value: String(items.length) }], text, { mode: memory.mode(), entries: items.map((item) => ({ id: item.id, scope: item.scope, kind: item.kind, pinned: item.pinned, summary: firstLine(item.text) })) });
    },
  };
}

function createMemoryReadTool(ports: WorkspacePorts): ToolDefinition {
  return {
    name: MEMORY_READ,
    title: "Odczyt pamięci",
    description:
      "Zwraca pełną treść wpisu pamięci po identyfikatorze z MemoryList.\n\n" +
      "# Instrukcje\n" +
      "- id ma postać <zakres>/<plik> albo identyfikatora wpisu sesji.\n\n" +
      "NIE należy zgadywać identyfikatorów; wykaz podaje MemoryList.\n\n" +
      "Przykład: id „project/feedback_testy.md”.",
    inputSchema: { type: "object", properties: { id: { type: "string", description: "Identyfikator wpisu." } }, required: ["id"], additionalProperties: false },
    sideEffects: "read",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async run(input) {
      const id = textField(input, "id", { required: true, max: 300 });
      const item = port(ports).entries().find((entry) => entry.id === id);
      if (item === undefined) throw new ToolError("not_found", "No memory entry with id " + id + ".", "List the entries with MemoryList.");
      return conversationResult(MEMORY_READ, [{ key: "wpis", value: item.id }, { key: "rodzaj", value: item.kind }, { key: "zakres", value: item.scope }], item.text, item, item.text);
    },
  };
}

function createMemoryWriteTool(ports: WorkspacePorts): ToolDefinition {
  return {
    name: MEMORY_WRITE,
    title: "Zapis pamięci",
    description:
      "Zapisuje nowy wpis pamięci trwałej: fakt o użytkowniku, preferencję pracy, ustalenie projektu albo odnośnik.\n\n" +
      "# Instrukcje\n" +
      "- scope: project (domyślnie; pamięć repozytorium), user (wszystkie projekty użytkownika) albo session (do końca sesji).\n" +
      "- type: user, feedback, project albo reference; domyślnie zgodny z zakresem.\n" +
      "- text to samodzielny wpis zrozumiały bez rozmowy; zapis działa, gdy pamięć ma tryb on.\n\n" +
      "NIE należy zapisywać poświadczeń, danych osobowych bez prośby użytkownika ani treści wynikających wprost z kodu.\n\n" +
      "Przykład: scope „project”, type „feedback”, text „Testy uruchamiać poleceniem bun test packages/engine.”.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "Treść wpisu (do 4000 znaków)." },
        scope: { type: "string", enum: [...SCOPES], description: "Zakres. Domyślnie project." },
        type: { type: "string", enum: ["user", "feedback", "project", "reference"], description: "Rodzaj wpisu. Domyślnie zgodny z zakresem." },
      },
      required: ["text"],
      additionalProperties: false,
    },
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(input) {
      const memory = port(ports);
      const text = textField(input, "text", { required: true, max: 4000 });
      const scope = enumField(input, "scope", SCOPES, "project");
      const type = textField(input, "type");
      if (memory.mode() !== "on") throw new ToolError("memory_off", "Memory mode is " + memory.mode() + "; the entry was not written.", "The user turns memory on with /memory mode on.");
      const before = new Set(memory.entries().map((item) => item.id));
      const message = await memory.add(scope, text, type === "" ? undefined : type);
      const added = memory.entries().find((item) => !before.has(item.id));
      if (added === undefined) throw new ToolError("not_written", message);
      return conversationResult(MEMORY_WRITE, [{ key: "wpis", value: added.id }, { key: "zakres", value: scope }], message + " (" + added.id + ")", added);
    },
  };
}

function createMemoryForgetTool(ports: WorkspacePorts): ToolDefinition {
  return {
    name: MEMORY_FORGET,
    title: "Usunięcie pamięci",
    description:
      "Usuwa wpis pamięci po identyfikatorze, gdy wpis jest nieaktualny albo użytkownik prosi o zapomnienie.\n\n" +
      "# Instrukcje\n" +
      "- id pochodzi z MemoryList; usunięcie wpisu projektu albo użytkownika usuwa jego plik.\n\n" +
      "NIE należy usuwać wpisów bez powodu podanego przez użytkownika albo bez sprawdzenia ich nieaktualności.\n\n" +
      "Przykład: id „project/feedback_testy.md”.",
    inputSchema: { type: "object", properties: { id: { type: "string", description: "Identyfikator wpisu." } }, required: ["id"], additionalProperties: false },
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    async run(input, context) {
      const memory = port(ports);
      const id = textField(input, "id", { required: true, max: 300 });
      if (!memory.entries().some((item) => item.id === id)) throw new ToolError("not_found", "No memory entry with id " + id + ".");
      const decision = await context.permission({ tool: MEMORY_FORGET, sideEffects: "write", input, target: id });
      if (decision.behavior === "deny") throw new ToolError("permission_denied", decision.reason ?? "Forgetting the entry was denied.");
      const message = await memory.forget(id);
      const removed = !memory.entries().some((item) => item.id === id);
      return { ...conversationResult(MEMORY_FORGET, [{ key: "wpis", value: id }, { key: "usunięty", value: removed ? "tak" : "nie" }], message, { id, removed }), ...(removed ? {} : { isError: true }) };
    },
  };
}

export { MEMORY_FORGET, MEMORY_LIST, MEMORY_READ, MEMORY_WRITE, createMemoryForgetTool, createMemoryListTool, createMemoryReadTool, createMemoryWriteTool };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
