// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/projects/tools.ts
// Responsibility:   Narzędzia projektów modelu: Projects (wykaz, informacje, tworzenie, zmiana, usunięcie do kosza, dokumenty, wyszukiwanie, pamięć, rutyny cron), SendToProject i SendToProjectContext.
// Dependencies:     moduły store, tool, tools/conversation/common; biblioteka standardowa (node:fs, node:path).
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, isAbsolute, resolve } from "node:path";
import { ToolError } from "../tool.ts";
import type { ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { conversationResult, enumField, textField } from "../conversation/common.ts";
import { MAX_DOCUMENT_BYTES, ProjectStore, validCron } from "./store.ts";
import type { ProjectMeta, ProjectRoutine } from "./store.ts";

const PROJECTS = "Projects";
const SEND_TO_PROJECT = "SendToProject";
const SEND_TO_PROJECT_CONTEXT = "SendToProjectContext";

const ACTIONS = [
  "list",
  "info",
  "create",
  "update",
  "delete",
  "read",
  "write",
  "delete_document",
  "search",
  "memory_list",
  "memory_add",
  "memory_delete",
  "routine_list",
  "routine_add",
  "routine_remove",
] as const;
type ProjectAction = (typeof ACTIONS)[number];

/** Porty hosta narzędzi projektów. */
interface ProjectPorts {
  /** Katalog główny projektów. */
  root(): string;
  /** Przekazuje bieżący zestaw rutyn projektu do harmonogramu hosta; brak portu oznacza zapis bez planowania. */
  syncRoutines?(project: ProjectMeta, context: ToolContext): Promise<void> | void;
}

const COLOR = /^#[0-9a-fA-F]{6}$/;
const WRITE_ACTIONS: ReadonlySet<ProjectAction> = new Set(["create", "update", "delete", "write", "delete_document", "memory_add", "memory_delete", "routine_add", "routine_remove"]);

function iconField(input: Record<string, unknown>): string {
  const icon = textField(input, "icon", { max: 32 });
  if (icon !== "" && !/^[\p{L}\p{N}\p{Extended_Pictographic}\p{Emoji_Component}_-]+$/u.test(icon)) throw new ToolError("invalid_argument", "icon must be an emoji or an icon name.");
  return icon;
}

function colorField(input: Record<string, unknown>): string {
  const color = textField(input, "color", { max: 7 });
  if (color !== "" && !COLOR.test(color)) throw new ToolError("invalid_argument", "color must be #RRGGBB.");
  return color.toLowerCase();
}

function summary(meta: ProjectMeta, store: ProjectStore): string {
  return (meta.icon === "" ? "" : meta.icon + " ") + meta.name + " (" + meta.slug + ")" + (meta.description === "" ? "" : " — " + meta.description) + " · dokumenty: " + String(store.documents(meta.slug).length) + " · rutyny: " + String(meta.routines.length);
}

async function syncRoutines(ports: ProjectPorts, meta: ProjectMeta, context: ToolContext): Promise<string> {
  if (ports.syncRoutines === undefined) return "rutyny zapisane; host nie planuje rutyn";
  await ports.syncRoutines(meta, context);
  return "rutyny przekazane do harmonogramu";
}

async function permit(context: ToolContext, tool: string, input: Record<string, unknown>, target: string): Promise<void> {
  const decision = await context.permission({ tool, sideEffects: "write", input, target });
  if (decision.behavior === "deny") throw new ToolError("permission_denied", decision.reason ?? tool + " was denied.");
}

async function runAction(action: ProjectAction, input: Record<string, unknown>, context: ToolContext, ports: ProjectPorts): Promise<ToolResult> {
  const store = new ProjectStore(ports.root());
  const now = context.clock.now();
  const result = (text: string, data: unknown, body?: string): ToolResult => conversationResult(PROJECTS + " " + action, [{ key: "akcja", value: action }], text, data, body);
  if (action === "list") {
    const projects = store.list();
    return result(projects.length === 0 ? "Brak projektów w " + store.root + "." : projects.map((meta) => summary(meta, store)).join("\n"), { root: store.root, projects });
  }
  if (action === "search") {
    const only = textField(input, "project");
    const hits = store.search(textField(input, "query", { required: true, max: 200 }), only === "" ? undefined : store.resolve(only));
    return result(hits.length === 0 ? "Brak trafień." : hits.map((hit) => hit.project + "/" + hit.file + ":" + String(hit.line) + ": " + hit.text).join("\n"), { hits });
  }
  if (action === "create") {
    const name = textField(input, "name", { max: 100 }) || textField(input, "project", { max: 100 });
    if (name === "") throw new ToolError("invalid_argument", "name is required for create.");
    await permit(context, PROJECTS, input, name);
    const meta = store.create(name, { description: textField(input, "description", { max: 2000 }), icon: iconField(input), color: colorField(input) }, now);
    return result("Projekt utworzony: " + summary(meta, store) + ".", meta);
  }
  const slug = store.resolve(textField(input, "project", { required: true, max: 100 }));
  if (WRITE_ACTIONS.has(action)) await permit(context, PROJECTS, input, slug);
  const meta = store.meta(slug);
  switch (action) {
    case "info": {
      const documents = store.documents(slug);
      const context_ = store.context(slug);
      const lines = [summary(meta, store), "kolor: " + (meta.color || "—"), "dokumenty: " + (documents.join(", ") || "brak"), "skrzynka: " + String(store.inbox(slug).length), "pamięć: " + String(store.memories(slug).length), "rutyny: " + (meta.routines.map((routine) => routine.id + " " + routine.cron + (routine.enabled ? "" : " (wyłączona)")).join(", ") || "brak")];
      return result(lines.join("\n") + (context_ === "" ? "" : "\n\nKontekst projektu:\n" + context_), { ...meta, documents, inbox: store.inbox(slug), context: context_ }, context_);
    }
    case "update": {
      const updated: ProjectMeta = { ...meta, updatedAt: now };
      if (input["name"] !== undefined) updated.name = textField(input, "name", { required: true, max: 100 });
      if (input["description"] !== undefined) updated.description = textField(input, "description", { max: 2000 });
      if (input["icon"] !== undefined) updated.icon = iconField(input);
      if (input["color"] !== undefined) updated.color = colorField(input);
      store.saveMeta(updated);
      return result("Projekt zmieniony: " + summary(updated, store) + ".", updated);
    }
    case "delete": {
      if (input["confirm"] !== true) throw new ToolError("confirmation_required", "Deleting a project requires confirm=true.", "Confirm with the user before deleting " + slug + ".");
      const trashed = store.trash(slug, now);
      if (meta.routines.length > 0) await ports.syncRoutines?.({ ...meta, routines: [] }, context);
      return result("Projekt " + slug + " przeniesiony do kosza: " + trashed + ".", { slug, trashed });
    }
    case "read": {
      const path = textField(input, "path", { required: true, max: 500 });
      const text = store.readDocument(slug, path);
      return result(text, { project: slug, path, chars: text.length });
    }
    case "write": {
      const path = textField(input, "path", { required: true, max: 500 });
      const content = typeof input["content"] === "string" ? input["content"] : "";
      if (input["content"] === undefined) throw new ToolError("invalid_argument", "content is required.");
      const written = store.writeDocument(slug, path, content);
      store.saveMeta({ ...meta, updatedAt: now });
      return result("Dokument zapisany: " + written + ".", { project: slug, path: written, bytes: Buffer.byteLength(content) });
    }
    case "delete_document": {
      const path = textField(input, "path", { required: true, max: 500 });
      store.deleteDocument(slug, path);
      return result("Dokument usunięty: " + path + ".", { project: slug, path });
    }
    case "memory_list": {
      const memories = store.memories(slug);
      return result(memories.length === 0 ? "Pamięć projektu jest pusta." : memories.map((item) => item.id + ": " + item.text).join("\n"), { memories });
    }
    case "memory_add": {
      const entry = store.addMemory(slug, textField(input, "text", { required: true, max: 4000 }), now);
      return result("Wpis pamięci projektu: " + entry.id + ".", entry);
    }
    case "memory_delete": {
      const id = textField(input, "id", { required: true, max: 100 });
      store.deleteMemory(slug, id);
      return result("Wpis pamięci usunięty: " + id + ".", { id });
    }
    case "routine_list":
      return result(meta.routines.length === 0 ? "Projekt nie ma rutyn." : meta.routines.map((routine) => routine.id + " · " + routine.cron + " · " + routine.prompt).join("\n"), { routines: meta.routines });
    case "routine_add": {
      const cron = textField(input, "cron", { required: true, max: 100 });
      if (!validCron(cron)) throw new ToolError("invalid_argument", "cron must have 5 fields (minute hour day month weekday): " + cron + ".");
      const routine: ProjectRoutine = { id: "routine-" + String(meta.routines.reduce((max, item) => Math.max(max, Number(item.id.split("-")[1] ?? 0)), 0) + 1), cron, prompt: textField(input, "prompt", { required: true, max: 4000 }), enabled: input["enabled"] !== false };
      const updated = { ...meta, routines: [...meta.routines, routine], updatedAt: now };
      store.saveMeta(updated);
      return result("Rutyna " + routine.id + " dodana (" + cron + "); " + (await syncRoutines(ports, updated, context)) + ".", routine);
    }
    case "routine_remove": {
      const id = textField(input, "id", { required: true, max: 100 });
      if (!meta.routines.some((routine) => routine.id === id)) throw new ToolError("not_found", "No routine " + id + " in project " + slug + ".");
      const updated = { ...meta, routines: meta.routines.filter((routine) => routine.id !== id), updatedAt: now };
      store.saveMeta(updated);
      return result("Rutyna " + id + " usunięta; " + (await syncRoutines(ports, updated, context)) + ".", { id });
    }
    default:
      throw new ToolError("invalid_argument", "Unsupported action " + action + ".");
  }
}

function createProjectsTool(ports: ProjectPorts): ToolDefinition {
  return {
    name: PROJECTS,
    title: "Projekty",
    description:
      "Zarządza projektami użytkownika: metadane (nazwa, opis, ikona, kolor), dokumenty, kontekst, pamięć i rutyny cron projektu.\n\n" +
      "# Instrukcje\n" +
      "- action: list, info, create, update, delete (do kosza, wymaga confirm=true), read, write, delete_document, search, memory_list, memory_add, memory_delete, routine_list, routine_add, routine_remove.\n" +
      "- project to identyfikator albo nazwa projektu; create przyjmuje name (identyfikator powstaje z nazwy).\n" +
      "- read, write i delete_document działają na ścieżce path względem dokumentów projektu; write wymaga content.\n" +
      "- search szuka wszystkich słów query w kontekście, dokumentach, skrzynce i pamięci; bez project przeszukuje wszystkie projekty.\n" +
      "- routine_add przyjmuje cron (5 pól) i prompt; rutyny trafiają do harmonogramu hosta, gdy host go udostępnia.\n" +
      "- icon to emoji albo nazwa ikony; color w postaci #RRGGBB.\n\n" +
      "NIE należy usuwać projektu ani dokumentów bez zgody użytkownika; treść do projektu z rozmowy przesyła SendToProject.\n\n" +
      "Przykład: action „create”, name „Wydanie 1.1.1”, icon „🚀”, color „#1f6feb”.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: [...ACTIONS], description: "Działanie." },
        project: { type: "string", description: "Identyfikator albo nazwa projektu." },
        name: { type: "string", description: "Nazwa projektu (create, update)." },
        description: { type: "string", description: "Opis projektu." },
        icon: { type: "string", description: "Emoji albo nazwa ikony." },
        color: { type: "string", description: "Kolor #RRGGBB." },
        path: { type: "string", description: "Ścieżka dokumentu względem dokumentów projektu." },
        content: { type: "string", description: "Treść dokumentu (write)." },
        query: { type: "string", description: "Słowa do wyszukania (search)." },
        text: { type: "string", description: "Treść wpisu pamięci (memory_add)." },
        id: { type: "string", description: "Identyfikator wpisu pamięci albo rutyny." },
        cron: { type: "string", description: "Wyrażenie cron rutyny (5 pól)." },
        prompt: { type: "string", description: "Polecenie rutyny." },
        enabled: { type: "boolean", description: "Czy rutyna jest włączona. Domyślnie true." },
        confirm: { type: "boolean", description: "Potwierdzenie usunięcia projektu." },
      },
      required: ["action"],
      additionalProperties: false,
    },
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    async run(input, context) {
      return runAction(enumField(input, "action", ACTIONS), input, context, ports);
    },
  };
}

function createSendToProjectTool(ports: ProjectPorts): ToolDefinition {
  return {
    name: SEND_TO_PROJECT,
    title: "Przesłanie do projektu",
    description:
      "Przesyła do skrzynki projektu treść z rozmowy (notatkę, wynik, raport) albo kopię pliku tekstowego jako dokument Markdown.\n\n" +
      "# Instrukcje\n" +
      "- project to identyfikator albo nazwa; title to tytuł wpisu; content albo path (plik tekstowy do 5 MiB).\n" +
      "- Wpis trafia do inbox/<czas>-<tytuł>.md projektu i jest widoczny w wyszukiwaniu Projects.\n\n" +
      "NIE należy przesyłać poświadczeń ani danych poufnych bez polecenia użytkownika.\n\n" +
      "Przykład: project „wydanie-1-1-1”, title „Wyniki testów”, content „1126 testów, 0 błędów”.",
    inputSchema: {
      type: "object",
      properties: {
        project: { type: "string", description: "Identyfikator albo nazwa projektu." },
        title: { type: "string", description: "Tytuł wpisu (do 200 znaków)." },
        content: { type: "string", description: "Treść Markdown. Wymagana bez path." },
        path: { type: "string", description: "Plik tekstowy do skopiowania. Wymagany bez content." },
      },
      required: ["project", "title"],
      additionalProperties: false,
    },
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(input, context) {
      const store = new ProjectStore(ports.root());
      const slug = store.resolve(textField(input, "project", { required: true, max: 100 }));
      const title = textField(input, "title", { required: true, max: 200 });
      const raw = textField(input, "path");
      let content = typeof input["content"] === "string" ? input["content"] : "";
      if (raw !== "") {
        const path = isAbsolute(raw) ? raw : resolve(context.cwd, raw);
        if (!existsSync(path) || !statSync(path).isFile()) throw new ToolError("not_found", "File not found: " + path + ".");
        if (statSync(path).size > MAX_DOCUMENT_BYTES) throw new ToolError("too_large", "File exceeds " + String(MAX_DOCUMENT_BYTES) + " bytes.");
        content = (content === "" ? "" : content + "\n\n") + "Źródło: `" + basename(path) + "`\n\n" + readFileSync(path, "utf8");
      }
      if (content.trim() === "") throw new ToolError("invalid_argument", "content or path is required.");
      await permit(context, SEND_TO_PROJECT, input, slug);
      const written = store.deliver(slug, title, content, context.clock.now());
      return conversationResult(SEND_TO_PROJECT, [{ key: "projekt", value: slug }, { key: "plik", value: written }], "Przesłano do projektu " + slug + ": " + written + ".", { project: slug, path: written });
    },
  };
}

function createSendToProjectContextTool(ports: ProjectPorts): ToolDefinition {
  return {
    name: SEND_TO_PROJECT_CONTEXT,
    title: "Kontekst projektu",
    description:
      "Zapisuje kontekst projektu (cele, ustalenia, ograniczenia), który jest pokazywany w Projects action info i uwzględniany w wyszukiwaniu.\n\n" +
      "# Instrukcje\n" +
      "- mode append (domyślnie) dopisuje sekcję z datą; replace zastępuje cały kontekst.\n" +
      "- content w Markdown, do 20000 znaków.\n\n" +
      "NIE należy zastępować kontekstu (replace) bez polecenia użytkownika.\n\n" +
      "Przykład: project „wydanie-1-1-1”, content „Termin: 2026-12-20; tylko Linux x64 i Windows x64.”.",
    inputSchema: {
      type: "object",
      properties: {
        project: { type: "string", description: "Identyfikator albo nazwa projektu." },
        content: { type: "string", description: "Treść kontekstu w Markdown." },
        mode: { type: "string", enum: ["append", "replace"], description: "append albo replace. Domyślnie append." },
      },
      required: ["project", "content"],
      additionalProperties: false,
    },
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(input, context) {
      const store = new ProjectStore(ports.root());
      const slug = store.resolve(textField(input, "project", { required: true, max: 100 }));
      const content = textField(input, "content", { required: true, max: 20000 });
      const mode = enumField(input, "mode", ["append", "replace"] as const, "append");
      await permit(context, SEND_TO_PROJECT_CONTEXT, input, slug);
      const current = store.context(slug);
      const stamp = new Date(context.clock.now()).toISOString().slice(0, 10);
      const next = mode === "replace" || current.trim() === "" ? content + "\n" : current.replace(/\s*$/, "") + "\n\n## " + stamp + "\n\n" + content + "\n";
      const path = store.setContext(slug, next);
      return conversationResult(SEND_TO_PROJECT_CONTEXT, [{ key: "projekt", value: slug }, { key: "tryb", value: mode }], "Kontekst projektu " + slug + " zapisany (" + mode + "): " + path + ".", { project: slug, path, mode, chars: next.length });
    },
  };
}

/** Narzędzia projektów. */
function projectTools(ports: ProjectPorts): ToolDefinition[] {
  return [createProjectsTool(ports), createSendToProjectTool(ports), createSendToProjectContextTool(ports)];
}

export { ACTIONS as PROJECT_ACTIONS, PROJECTS, SEND_TO_PROJECT, SEND_TO_PROJECT_CONTEXT, projectTools };
export type { ProjectPorts };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
