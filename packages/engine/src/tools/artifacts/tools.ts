// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/artifacts/tools.ts
// Responsibility:   Narzędzia artefaktów: Artifact, ArtifactData, ArtifactComments, ArtifactCheck, AppifactRepl i ReadWidgetContext.
// Dependencies:     moduły store, tool, tools/conversation/common; biblioteka standardowa (node:fs, node:path, node:os).
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, extname, isAbsolute, join, resolve } from "node:path";
import { processEnvironment } from "@danaco-code-cli/config/environment.ts";
import { ToolError } from "../tool.ts";
import type { ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { conversationResult, enumField, textField } from "../conversation/common.ts";
import { ARTIFACT_TYPES, ArtifactStore, MAX_CONTENT_BYTES } from "./store.ts";
import type { AccessLevel, ArtifactMeta, DbQuery, DbWrite } from "./store.ts";

const ARTIFACT = "Artifact";
const ARTIFACT_DATA = "ArtifactData";
const ARTIFACT_COMMENTS = "ArtifactComments";
const ARTIFACT_CHECK = "ArtifactCheck";
const APPIFACT_REPL = "AppifactRepl";
const READ_WIDGET_CONTEXT = "ReadWidgetContext";

const ARTIFACT_ACTIONS = ["publish", "list", "read", "list_types", "watch", "unwatch", "status", "read_db", "write_db", "pin", "unpin"] as const;
const DB_OPS = ["get", "list", "query", "set", "update", "delete", "batch"] as const;
const DATA_ACTIONS = ["get", "list", "query", "set", "update", "delete", "batch", "profiles"] as const;
const LEVELS = ["view", "interact", "admin"] as const;
const COMMENT_ACTIONS = ["read", "reply", "resolve", "watch"] as const;
const OUTPUT_CAP = 30000;
const FRAME = "\u0001artifact ";
const RESULT = "\u0001result ";
const REPL_TIMEOUT_S = 60;

/** Porty hosta narzędzi artefaktów. */
interface ArtifactPorts {
  /** Katalog główny artefaktów. */
  root(): string;
  /** Powiadamia host o nowej albo zmienionej wersji artefaktu (odświeżenie widoku). */
  published?(meta: ArtifactMeta, context: ToolContext): Promise<void> | void;
}

async function permit(context: ToolContext, tool: string, input: Record<string, unknown>, target: string): Promise<void> {
  const decision = await context.permission({ tool, sideEffects: "write", input, target });
  if (decision.behavior === "deny") throw new ToolError("permission_denied", decision.reason ?? tool + " was denied.");
}

function pathOf(context: ToolContext, raw: string): string {
  return isAbsolute(raw) ? raw : resolve(context.cwd, raw);
}

function objectField(input: Record<string, unknown>, field: string): Record<string, unknown> | undefined {
  const value = input[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "object" || Array.isArray(value)) throw new ToolError("invalid_argument", field + " must be an object.");
  return value as Record<string, unknown>;
}

function dataFromInput(context: ToolContext, input: Record<string, unknown>): Record<string, unknown> | undefined {
  const inline = objectField(input, "data");
  const file = textField(input, "file_path");
  if (inline !== undefined && file !== "") throw new ToolError("invalid_argument", "Pass data or file_path, not both.");
  if (file === "") return inline;
  const path = pathOf(context, file);
  if (!existsSync(path)) throw new ToolError("not_found", "File not found: " + path + ".");
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("not an object");
    return parsed as Record<string, unknown>;
  } catch (failure) {
    throw new ToolError("invalid_argument", "file_path must hold a JSON object: " + (failure instanceof Error ? failure.message : String(failure)));
  }
}

function writesFromInput(input: Record<string, unknown>, context: ToolContext): DbWrite[] {
  const raw = input["writes"];
  if (!Array.isArray(raw)) throw new ToolError("invalid_argument", "writes must be an array.");
  return raw.map((item, index) => {
    if (typeof item !== "object" || item === null) throw new ToolError("invalid_argument", "writes[" + String(index) + "] must be an object.");
    const write = item as Record<string, unknown>;
    const entry: DbWrite = {
      op: enumField(write, "op", ["set", "update", "delete"] as const),
      collection: textField(write, "collection", { required: true, max: 64 }),
      doc_id: textField(write, "doc_id", { required: true, max: 64 }),
    };
    const data = dataFromInput(context, write);
    if (data !== undefined) entry.data = data;
    if (typeof write["version"] === "number") entry.version = write["version"];
    return entry;
  });
}

function levelOf(input: Record<string, unknown>): AccessLevel {
  return enumField(input, "as_level", LEVELS, "admin");
}

/** Wykonuje operację bazy dokumentów; wspólna dla Artifact (read_db, write_db), ArtifactData i REPL. */
function dbOperation(store: ArtifactStore, id: string, op: (typeof DB_OPS)[number], input: Record<string, unknown>, level: AccessLevel, context: ToolContext): unknown {
  const collection = (): string => textField(input, "collection", { required: true, max: 64 });
  const docId = (): string => textField(input, "doc_id", { required: true, max: 64 });
  switch (op) {
    case "get": {
      const ids = Array.isArray(input["ids"]) ? (input["ids"] as unknown[]).map(String) : [docId()];
      const docs = ids.map((one) => store.getDoc(id, collection(), one)).filter((doc) => doc !== undefined);
      return { docs };
    }
    case "list":
      if (input["collection"] === undefined) return { collections: store.collections(id) };
      return store.query(id, collection(), { limit: typeof input["limit"] === "number" ? input["limit"] : undefined } as DbQuery);
    case "query":
      return store.query(id, collection(), (objectField(input, "query") ?? {}) as DbQuery);
    case "set":
    case "update":
    case "delete": {
      const write: DbWrite = { op, collection: collection(), doc_id: docId() };
      const data = dataFromInput(context, input);
      if (data !== undefined) write.data = data;
      return { written: store.write(id, [write], level), deleted: op === "delete" };
    }
    case "batch":
      return { written: store.write(id, writesFromInput(input, context), level) };
  }
}

const WRITE_OPS: ReadonlySet<string> = new Set(["set", "update", "delete", "batch"]);

function describe(meta: ArtifactMeta): string {
  return (meta.icon === "" ? "" : meta.icon + " ") + meta.title + " · " + meta.url + " · v" + String(meta.version) + " · " + meta.type + (meta.pinned ? " · przypięty" : "") + (meta.watched ? " · obserwowany" : "");
}

function typeOfPath(path: string): string {
  const extension = extname(path).slice(1).toLowerCase();
  return extension in ARTIFACT_TYPES ? extension : "";
}

async function runArtifact(input: Record<string, unknown>, context: ToolContext, ports: ArtifactPorts): Promise<ToolResult> {
  const store = new ArtifactStore(ports.root(), () => context.clock.now());
  const action = enumField(input, "action", ARTIFACT_ACTIONS, "list");
  const result = (text: string, data: unknown, body?: string): ToolResult => conversationResult(ARTIFACT + " " + action, [{ key: "akcja", value: action }], text, data, body);
  const ref = (): string => textField(input, "url", { required: true, max: 200 });
  switch (action) {
    case "list_types":
      return result(Object.entries(ARTIFACT_TYPES).map(([type, mime]) => type + " — " + mime).join("\n"), { types: ARTIFACT_TYPES });
    case "list": {
      const all = store.list();
      const limit = Math.min(200, Math.max(1, Math.trunc(typeof input["limit"] === "number" ? input["limit"] : 50)));
      const offset = Number(textField(input, "page_token") || "0");
      if (!Number.isInteger(offset) || offset < 0) throw new ToolError("invalid_argument", "page_token is not valid.");
      const page = all.slice(offset, offset + limit);
      const next = offset + limit < all.length ? String(offset + limit) : undefined;
      return result(page.length === 0 ? "Brak artefaktów w " + store.root + "." : page.map(describe).join("\n"), { artifacts: page, ...(next === undefined ? {} : { next_page_token: next }) });
    }
    case "status": {
      const meta = store.resolve(ref());
      const comments = store.comments(meta.id);
      const open = comments.threads.filter((thread) => thread.status === "open").length;
      return result(describe(meta) + "\nkolekcje: " + (store.collections(meta.id).join(", ") || "brak") + " · wątki otwarte: " + String(open), { ...meta, collections: store.collections(meta.id), open_threads: open });
    }
    case "read": {
      const { meta, text } = store.content(ref(), typeof input["version"] === "number" ? input["version"] : undefined);
      const outDir = textField(input, "out_dir");
      if (outDir !== "") {
        const directory = pathOf(context, outDir);
        mkdirSync(directory, { recursive: true });
        const file = join(directory, meta.id + "." + meta.type);
        writeFileSync(file, text);
        return result("Treść zapisana: " + file + ".", { ...meta, path: file });
      }
      return result(text, { ...meta, chars: text.length }, undefined);
    }
    case "watch":
    case "unwatch": {
      const meta = store.update(ref(), { watched: action === "watch" });
      return result((action === "watch" ? "Obserwuję " : "Przestałem obserwować ") + meta.url + ".", meta);
    }
    case "pin":
    case "unpin": {
      const meta = store.update(ref(), { pinned: action === "pin" });
      return result((action === "pin" ? "Przypięto " : "Odpięto ") + meta.url + ".", meta);
    }
    case "read_db":
    case "write_db": {
      const meta = store.resolve(ref());
      const raw = textField(input, "db_op");
      const op = raw === "" ? (action === "write_db" ? (Array.isArray(input["writes"]) ? "batch" : "set") : input["doc_id"] !== undefined ? "get" : input["query"] !== undefined ? "query" : "list") : enumField(input, "db_op", DB_OPS);
      if (action === "read_db" && WRITE_OPS.has(op)) throw new ToolError("invalid_argument", "read_db does not accept db_op " + op + "; use write_db.");
      if (action === "write_db" && !WRITE_OPS.has(op)) throw new ToolError("invalid_argument", "write_db needs db_op set, update, delete or batch.");
      if (WRITE_OPS.has(op)) await permit(context, ARTIFACT, input, meta.id);
      const data = dbOperation(store, meta.id, op as (typeof DB_OPS)[number], input, levelOf(input), context);
      return result(JSON.stringify(data, null, 2), data);
    }
    case "publish": {
      await permit(context, ARTIFACT, input, textField(input, "title") || textField(input, "url") || "artifact");
      const file = textField(input, "file_path");
      const edits = input["edits"];
      const target = textField(input, "url");
      if (Array.isArray(edits)) {
        if (target === "") throw new ToolError("invalid_argument", "edits need url of the artifact to change.");
        const parsed = edits.map((item, index) => {
          const edit = (item ?? {}) as Record<string, unknown>;
          if (typeof edit["old_str"] !== "string" || typeof edit["new_str"] !== "string") throw new ToolError("invalid_argument", "edits[" + String(index) + "] needs old_str and new_str.");
          return { old_str: edit["old_str"], new_str: edit["new_str"] };
        });
        const meta = store.edit(target, parsed);
        await ports.published?.(meta, context);
        return result("Nowa wersja " + describe(meta) + " (" + String(parsed.length) + " zmian).", meta);
      }
      let text = typeof input["data"] === "string" ? input["data"] : "";
      let type = textField(input, "type");
      if (file !== "") {
        const path = pathOf(context, file);
        if (!existsSync(path) || !statSync(path).isFile()) throw new ToolError("not_found", "File not found: " + path + ".");
        if (statSync(path).size > MAX_CONTENT_BYTES) throw new ToolError("too_large", "File exceeds " + String(MAX_CONTENT_BYTES) + " bytes.");
        text = readFileSync(path, "utf8");
        if (type === "") type = typeOfPath(path);
        if (textField(input, "title") === "" && target === "") input = { ...input, title: basename(path, extname(path)) };
      }
      if (text === "") throw new ToolError("invalid_argument", "publish needs file_path or data (text content).");
      if (type === "") type = target === "" ? "html" : store.resolve(target).type;
      const title = textField(input, "title", { max: 200 });
      if (target === "" && title === "") throw new ToolError("invalid_argument", "title is required for a new artifact.");
      const capabilities = objectField(input, "capabilities");
      const contract = textField(input, "contract");
      const published = store.publish({ title, description: textField(input, "description", { max: 2000 }), icon: textField(input, "icon", { max: 32 }), favicon: textField(input, "favicon", { max: 200 }), type, text, ...(target === "" ? {} : { ref: target }), force: input["force"] === true, ...(input["pin"] === undefined ? {} : { pin: input["pin"] === true }), ...(contract === "" ? {} : { contract }), ...(capabilities === undefined ? {} : { capabilities }) });
      await ports.published?.(published.meta, context);
      return result((published.created ? "Opublikowano " : "Nowa wersja ") + describe(published.meta) + ".", published.meta);
    }
  }
}

function createArtifactTool(ports: ArtifactPorts): ToolDefinition {
  const property = (type: string, description: string): Record<string, unknown> => ({ type, description });
  return {
    name: ARTIFACT,
    title: "Artefakt",
    description:
      "Publikuje i czyta artefakty (strony HTML, Markdown, SVG, JSON, CSV, diagramy) z wersjonowaniem oraz odczytuje i zapisuje ich bazę dokumentów.\n\n" +
      "# Instrukcje\n" +
      "- action: publish, list, read, list_types, watch, unwatch, status, read_db, write_db, pin, unpin; domyślnie list.\n" +
      "- publish przyjmuje file_path (typ z rozszerzenia) albo data (tekst) wraz z type; nowy artefakt wymaga title. Z url dodaje nową wersję istniejącego; edits (old_str/new_str, każdy dokładnie raz) zmienia treść bez ponownego wysyłania całości.\n" +
      "- Artefakt o tym samym tytule istnieje: podaj url, a dla nowego artefaktu force=true.\n" +
      "- read zwraca treść wersji (version) albo zapisuje ją do out_dir; status pokazuje kolekcje i otwarte wątki komentarzy.\n" +
      "- read_db i write_db używają db_op: get, list, query, set, update, delete, batch; dokument to collection/doc_id, dane w data albo file_path (JSON).\n" +
      "- query.where to lista warunków [pole, operator, wartość] (==, !=, <, <=, >, >=, in, contains, exists), order_by {field, direction}, limit i cursor.\n" +
      "- writes (batch, do 100) wykonuje się atomowo; version w zapisie wymaga zgodnej wersji dokumentu (version_mismatch przy konflikcie).\n" +
      "- as_level: view (tylko odczyt), interact, admin (domyślnie); kolekcje z podkreśleniem na początku wymagają admin.\n\n" +
      "NIE należy publikować poświadczeń ani danych poufnych w artefakcie; NIE należy zapisywać danych bez zgody użytkownika w cudzym artefakcie.\n\n" +
      "Przykład: action „publish”, file_path „/projekt/raport.html”, title „Raport tygodniowy”.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: [...ARTIFACT_ACTIONS], description: "Działanie." },
        db_op: { type: "string", enum: [...DB_OPS], description: "Operacja bazy dla read_db i write_db." },
        url: property("string", "Adres artefaktu (artifact://<id>), identyfikator albo tytuł."),
        title: property("string", "Tytuł artefaktu."),
        description: property("string", "Opis artefaktu."),
        label: property("string", "Etykieta wersji."),
        icon: property("string", "Emoji albo nazwa ikony."),
        favicon: property("string", "Adres ikony karty."),
        type: { type: "string", enum: Object.keys(ARTIFACT_TYPES), description: "Rodzaj treści." },
        file_path: property("string", "Plik z treścią (publish) albo JSON dokumentu (zapis bazy)."),
        data: { description: "Treść artefaktu (publish, tekst) albo dokument bazy (obiekt)." },
        edits: { type: "array", items: { type: "object", properties: { old_str: { type: "string" }, new_str: { type: "string" } }, required: ["old_str", "new_str"] }, description: "Zamiany tekstu w istniejącej treści." },
        version: property("number", "Wersja treści do odczytu."),
        force: property("boolean", "Pozwala utworzyć artefakt o istniejącym tytule."),
        pin: property("boolean", "Przypina nowy artefakt."),
        collection: property("string", "Kolekcja dokumentów."),
        doc_id: property("string", "Identyfikator dokumentu."),
        ids: { type: "array", items: { type: "string" }, description: "Identyfikatory dokumentów (get)." },
        writes: { type: "array", items: { type: "object" }, description: "Zapisy batch: {op, collection, doc_id, data?, file_path?, version?}." },
        query: { type: "object", description: "Zapytanie: where, order_by, limit, cursor." },
        as_level: { type: "string", enum: [...LEVELS], description: "Poziom dostępu do bazy." },
        limit: property("number", "Liczba wyników."),
        page_token: property("string", "Token kolejnej strony listy."),
        scope: { type: "string", enum: ["mine", "shared", "all"], description: "Zakres listy; magazyn lokalny zawiera artefakty tej instalacji." },
        out_dir: property("string", "Katalog zapisu treści (read)."),
        prompt: property("string", "Polecenie powiązane z wersją."),
        capabilities: { type: "object", description: "Możliwości widżetu (np. db, files)." },
        contract: property("string", "Wersja kontraktu: latest albo numer."),
      },
      additionalProperties: false,
    },
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(input, context) {
      return runArtifact(input, context, ports);
    },
  };
}

function createArtifactDataTool(ports: ArtifactPorts): ToolDefinition {
  return {
    name: ARTIFACT_DATA,
    title: "Dane artefaktu",
    description:
      "Odczytuje i zapisuje dokumenty bazy artefaktu: kolekcje, zapytania, zapisy pojedyncze i wsadowe.\n\n" +
      "# Instrukcje\n" +
      "- action: get, list, query, set, update, delete, batch, profiles; url wskazuje artefakt.\n" +
      "- list bez collection zwraca kolekcje; get przyjmuje doc_id albo ids; query przyjmuje where, order_by, limit, cursor.\n" +
      "- set zastępuje dokument; update scala pola (null usuwa pole); delete usuwa; batch wykonuje writes atomowo (do 100).\n" +
      "- profiles zwraca poziomy as_level: view, interact, admin.\n\n" +
      "NIE należy zapisywać danych poza kolekcjami artefaktu.\n\n" +
      "Przykład: action „query”, url „artifact://art-1a2b”, collection „zadania”, query {where: [[„status”, „==”, „open”]]}.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: [...DATA_ACTIONS], description: "Działanie." },
        url: { type: "string", description: "Adres artefaktu." },
        collection: { type: "string", description: "Kolekcja." },
        doc_id: { type: "string", description: "Identyfikator dokumentu." },
        ids: { type: "array", items: { type: "string" }, description: "Identyfikatory (get)." },
        query: { type: "object", description: "Zapytanie." },
        data: { type: "object", description: "Dokument." },
        file_path: { type: "string", description: "Plik JSON z dokumentem." },
        writes: { type: "array", items: { type: "object" }, description: "Zapisy batch." },
        out_dir: { type: "string", description: "Katalog zapisu wyniku." },
        as_level: { type: "string", enum: [...LEVELS], description: "Poziom dostępu." },
      },
      required: ["action", "url"],
      additionalProperties: false,
    },
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    async run(input, context) {
      const store = new ArtifactStore(ports.root(), () => context.clock.now());
      const action = enumField(input, "action", DATA_ACTIONS);
      const meta = store.resolve(textField(input, "url", { required: true, max: 200 }));
      if (action === "profiles") {
        const data = { levels: { view: "odczyt", interact: "odczyt i zapis kolekcji publicznych", admin: "pełny dostęp, także kolekcje zaczynające się od _" } };
        return conversationResult(ARTIFACT_DATA + " profiles", [{ key: "artefakt", value: meta.id }], JSON.stringify(data, null, 2), data);
      }
      if (WRITE_OPS.has(action)) await permit(context, ARTIFACT_DATA, input, meta.id);
      const data = dbOperation(store, meta.id, action, input, levelOf(input), context);
      const text = JSON.stringify(data, null, 2);
      const outDir = textField(input, "out_dir");
      if (outDir !== "") {
        const directory = pathOf(context, outDir);
        mkdirSync(directory, { recursive: true });
        const file = join(directory, meta.id + "-" + action + ".json");
        writeFileSync(file, text + "\n");
        return conversationResult(ARTIFACT_DATA + " " + action, [{ key: "plik", value: file }], "Wynik zapisany: " + file + ".", { path: file });
      }
      return conversationResult(ARTIFACT_DATA + " " + action, [{ key: "artefakt", value: meta.id }], text, data);
    },
  };
}

function createArtifactCommentsTool(ports: ArtifactPorts): ToolDefinition {
  return {
    name: ARTIFACT_COMMENTS,
    title: "Komentarze artefaktu",
    description:
      "Czyta komentarze widzów artefaktu, odpowiada w wątkach, zamyka wątki i włącza obserwację nowych komentarzy.\n\n" +
      "# Instrukcje\n" +
      "- action: read (nowe wiadomości po cursor, kursor w wyniku), reply (thread_id, text), resolve (thread_id), watch (on: true albo false).\n" +
      "- Odpowiedź identyczna z ostatnią wiadomością agenta w wątku jest odrzucana; acknowledge_duplicate=true ją przepuszcza.\n\n" +
      "NIE należy zamykać wątku bez wykonania prośby w nim zawartej.\n\n" +
      "Przykład: action „reply”, url „artifact://art-1a2b”, thread_id „th-1”, text „Poprawiono tabelę.”.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: [...COMMENT_ACTIONS], description: "Działanie." },
        url: { type: "string", description: "Adres artefaktu." },
        thread_id: { type: "string", description: "Identyfikator wątku." },
        text: { type: "string", description: "Treść odpowiedzi." },
        cursor: { type: "string", description: "Numer ostatnio odczytanej wiadomości." },
        acknowledge_duplicate: { type: "boolean", description: "Pozwala wysłać powtórzoną odpowiedź." },
        on: { type: "boolean", description: "Włącza albo wyłącza obserwację (watch)." },
      },
      required: ["action", "url"],
      additionalProperties: false,
    },
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(input, context) {
      const store = new ArtifactStore(ports.root(), () => context.clock.now());
      const action = enumField(input, "action", COMMENT_ACTIONS);
      const meta = store.resolve(textField(input, "url", { required: true, max: 200 }));
      const result = (text: string, data: unknown): ToolResult => conversationResult(ARTIFACT_COMMENTS + " " + action, [{ key: "artefakt", value: meta.id }], text, data);
      const threadId = (): string => textField(input, "thread_id", { required: true, max: 64 });
      switch (action) {
        case "read": {
          const cursor = Number(textField(input, "cursor") || "0");
          if (!Number.isInteger(cursor) || cursor < 0) throw new ToolError("invalid_argument", "cursor must be a message number.");
          const state = store.comments(meta.id);
          const threads = state.threads
            .map((thread) => ({ ...thread, messages: thread.messages.filter((message) => message.seq > cursor) }))
            .filter((thread) => thread.messages.length > 0);
          const text = threads.length === 0 ? "Brak nowych komentarzy." : threads.map((thread) => thread.id + " [" + thread.status + "]" + (thread.anchor === "" ? "" : " @" + thread.anchor) + "\n" + thread.messages.map((message) => "  " + String(message.seq) + " " + message.author + ": " + message.text).join("\n")).join("\n");
          return result(text, { threads, cursor: String(state.seq) });
        }
        case "reply": {
          const text = textField(input, "text", { required: true, max: 5000 });
          const thread = store.comments(meta.id).threads.find((item) => item.id === threadId());
          if (thread === undefined) throw new ToolError("not_found", "No thread " + threadId() + ".");
          const last = [...thread.messages].reverse().find((message) => message.author === "agent");
          if (last?.text === text && input["acknowledge_duplicate"] !== true) throw new ToolError("duplicate", "The same reply was already sent in " + thread.id + ".", "Change the text or pass acknowledge_duplicate=true.");
          await permit(context, ARTIFACT_COMMENTS, input, meta.id);
          const added = store.addComment(meta.id, { author: "agent", text, threadId: thread.id });
          return result("Odpowiedź dodana w " + thread.id + ".", added);
        }
        case "resolve": {
          await permit(context, ARTIFACT_COMMENTS, input, meta.id);
          const thread = store.resolveThread(meta.id, threadId());
          return result("Wątek " + thread.id + " zamknięty.", thread);
        }
        case "watch": {
          const on = input["on"] !== false;
          const updated = store.update(meta.id, { watched: on });
          return result((on ? "Obserwacja komentarzy włączona" : "Obserwacja komentarzy wyłączona") + ": " + updated.url + ".", updated);
        }
      }
    },
  };
}

function createArtifactCheckTool(ports: ArtifactPorts): ToolDefinition {
  return {
    name: ARTIFACT_CHECK,
    title: "Sprawdzenie artefaktów",
    description:
      "Sprawdza spójność artefaktów: obecność treści każdej wersji, poprawność JSON treści i dokumentów bazy, parzystość znaczników HTML oraz wątki komentarzy.\n\n" +
      "# Instrukcje\n" +
      "- action: verify; url zawęża sprawdzenie do jednego artefaktu, bez url sprawdza wszystkie.\n" +
      "- Wynik zawiera listę problemów z artefaktem i miejscem; brak problemów to ok.\n\n" +
      "NIE zmienia danych.\n\n" +
      "Przykład: action „verify”, url „artifact://art-1a2b”.",
    inputSchema: { type: "object", properties: { action: { type: "string", enum: ["verify"], description: "Działanie." }, url: { type: "string", description: "Adres artefaktu." } }, required: ["action"], additionalProperties: false },
    sideEffects: "read",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async run(input, context) {
      const store = new ArtifactStore(ports.root(), () => context.clock.now());
      enumField(input, "action", ["verify"] as const);
      const target = textField(input, "url");
      const list = target === "" ? store.list() : [store.resolve(target)];
      const problems: { artifact: string; where: string; problem: string }[] = [];
      for (const meta of list) {
        const report = (where: string, problem: string): void => void problems.push({ artifact: meta.id, where, problem });
        for (let version = 1; version <= meta.version; version += 1) {
          const path = join(store.dirOf(meta.id), "content", "v" + String(version) + "." + meta.type);
          if (!existsSync(path)) report("v" + String(version), "missing content");
        }
        try {
          const { text } = store.content(meta.id);
          if (meta.type === "json") JSON.parse(text);
          if (meta.type === "html") {
            const open = (text.match(/<(div|section|table|ul|ol|script|style|body|html|head|main)\b[^>]*>/gi) ?? []).length;
            const close = (text.match(/<\/(div|section|table|ul|ol|script|style|body|html|head|main)>/gi) ?? []).length;
            if (open !== close) report("content", "unbalanced tags: " + String(open) + " open, " + String(close) + " closed");
          }
        } catch (failure) {
          report("content", failure instanceof Error ? failure.message : String(failure));
        }
        for (const collection of store.collections(meta.id)) {
          const directory = join(store.dirOf(meta.id), "db", collection);
          for (const name of readdirSync(directory).filter((file) => file.endsWith(".json"))) {
            try {
              const doc = JSON.parse(readFileSync(join(directory, name), "utf8")) as { id?: string; data?: unknown };
              if (doc.id !== name.slice(0, -5) || typeof doc.data !== "object") report(collection + "/" + name, "document does not match its file");
            } catch {
              report(collection + "/" + name, "invalid JSON");
            }
          }
        }
        for (const thread of store.comments(meta.id).threads) if (thread.messages.length === 0) report(thread.id, "thread without messages");
      }
      const text = problems.length === 0 ? "ok: sprawdzono " + String(list.length) + " artefaktów, brak problemów." : problems.map((item) => item.artifact + " " + item.where + ": " + item.problem).join("\n");
      return conversationResult(ARTIFACT_CHECK, [{ key: "artefakty", value: String(list.length) }, { key: "problemy", value: String(problems.length) }], text, { ok: problems.length === 0, checked: list.length, problems });
    },
  };
}

/** Skrypt procesu potomnego REPL: wywołania `claude.use(...)` trafiają do rodzica jako ramki NDJSON w stdout. */
const REPL_CHILD = `
const FRAME = ${JSON.stringify(FRAME)};
const RESULT = ${JSON.stringify(RESULT)};
const pending = new Map();
let counter = 0;
(async () => {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of Bun.stdin.stream()) {
    buffer += decoder.decode(chunk, { stream: true });
    let index;
    while ((index = buffer.indexOf("\\n")) >= 0) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      if (line.trim() === "") continue;
      const message = JSON.parse(line);
      const entry = pending.get(message.id);
      if (entry === undefined) continue;
      pending.delete(message.id);
      if (message.ok) entry.resolve(message.result); else entry.reject(new Error(message.error));
    }
  }
})();
const call = (verb, args) => new Promise((resolve, reject) => {
  const id = ++counter;
  pending.set(id, { resolve, reject });
  process.stdout.write(FRAME + JSON.stringify({ id, verb, args }) + "\\n");
});
const namespace = (name, verbs) => Object.fromEntries(verbs.map((verb) => [verb, (args = {}) => call(name + "." + verb, args)]));
const claude = {
  use(name) {
    if (name === "db") return namespace("db", ["get", "list", "query", "set", "update", "delete", "batch"]);
    if (name === "files") return namespace("files", ["read", "versions"]);
    if (name === "assets") return namespace("assets", ["list", "get", "put", "delete"]);
    throw new Error("Unknown capability " + String(name) + "; use db, files or assets.");
  },
  see: () => call("see", {}),
};
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
let outcome;
try {
  const code = await Bun.file(process.argv[2]).text();
  const value = await new AsyncFunction("claude", code)(claude);
  outcome = { ok: true, value: value === undefined ? null : value };
} catch (failure) {
  outcome = { ok: false, error: failure instanceof Error ? failure.message : String(failure) };
}
await new Promise((done) => process.stdout.write(RESULT + JSON.stringify(outcome) + "\\n", done));
process.exit(0);
`;

type ReplFrame = { id: number; verb: string; args: Record<string, unknown> };

function replVerb(store: ArtifactStore, meta: ArtifactMeta, frame: ReplFrame, context: ToolContext): unknown {
  const [namespace, verb] = frame.verb.split(".") as [string, string | undefined];
  const args = frame.args;
  if (frame.verb === "see") return { ...meta, content: store.content(meta.id).text, collections: store.collections(meta.id) };
  if (namespace === "db" && verb !== undefined && (DB_OPS as readonly string[]).includes(verb)) {
    const level = enumField(args, "as_level", LEVELS, "admin");
    return dbOperation(store, meta.id, verb as (typeof DB_OPS)[number], { ...args, ...(typeof args["id"] === "string" && args["doc_id"] === undefined ? { doc_id: args["id"] } : {}) }, level, context);
  }
  if (namespace === "files" && verb === "read") return { text: store.content(meta.id, typeof args["version"] === "number" ? args["version"] : undefined).text };
  if (namespace === "files" && verb === "versions") return { current: meta.version, versions: Array.from({ length: meta.version }, (_, index) => index + 1) };
  if (namespace === "assets" && verb !== undefined) {
    const directory = join(store.dirOf(meta.id), "assets");
    const name = typeof args["name"] === "string" ? args["name"] : "";
    if (verb !== "list" && !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,100}$/.test(name)) throw new Error("assets name must match [A-Za-z0-9][A-Za-z0-9_.-]{0,100}.");
    if (verb === "list") return { assets: existsSync(directory) ? readdirSync(directory) : [] };
    if (verb === "get") return { name, text: readFileSync(join(directory, name), "utf8") };
    if (verb === "put") {
      mkdirSync(directory, { recursive: true });
      writeFileSync(join(directory, name), String(args["text"] ?? ""));
      return { name };
    }
    if (verb === "delete") {
      rmSync(join(directory, name), { force: true });
      return { name };
    }
  }
  throw new Error("Unknown verb " + frame.verb + ".");
}

function createAppifactReplTool(ports: ArtifactPorts): ToolDefinition {
  return {
    name: APPIFACT_REPL,
    title: "REPL artefaktu",
    description:
      "Wykonuje raz fragment kodu JavaScript (funkcja asynchroniczna) z dostępem do artefaktu przez obiekt claude: bazy dokumentów, treści plików i zasobów.\n\n" +
      "# Instrukcje\n" +
      "- artifact to adres, identyfikator albo tytuł artefaktu; code to treść funkcji; wartość z return trafia do wyniku jako JSON.\n" +
      "- claude.use(\"db\") udostępnia get, list, query, set, update, delete, batch (argumenty jak w ArtifactData, dokument po id albo doc_id).\n" +
      "- claude.use(\"files\") udostępnia read({version}) i versions(); claude.use(\"assets\") list, get, put, delete.\n" +
      "- claude.see() zwraca metadane, treść i kolekcje artefaktu.\n" +
      "- console.log trafia do wyniku; wynik jest ucięty do 30000 znaków; czas wykonania ograniczony do timeout_s (domyślnie 60).\n\n" +
      "NIE należy używać do operacji na plikach projektu ani do uruchamiania poleceń; służą do tego narzędzia plików i powłoki.\n\n" +
      "Przykład: artifact „art-1a2b”, code „const db = claude.use('db'); return await db.query({collection: 'zadania'});”.",
    inputSchema: {
      type: "object",
      properties: {
        skill: { type: "string", description: "Nazwa umiejętności, w której kontekście działa kod (informacyjnie)." },
        artifact: { type: "string", description: "Artefakt." },
        code: { type: "string", description: "Treść funkcji asynchronicznej." },
        timeout_s: { type: "number", description: "Limit czasu w sekundach (1–300). Domyślnie 60." },
      },
      required: ["artifact", "code"],
      additionalProperties: false,
    },
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    async run(input, context) {
      const store = new ArtifactStore(ports.root(), () => context.clock.now());
      const meta = store.resolve(textField(input, "artifact", { required: true, max: 200 }));
      const code = textField(input, "code", { required: true, max: 200_000 });
      const timeout = Math.min(300, Math.max(1, typeof input["timeout_s"] === "number" ? input["timeout_s"] : REPL_TIMEOUT_S));
      await permit(context, APPIFACT_REPL, input, meta.id);
      const work = mkdtempSync(join(tmpdir(), "danaco-repl-"));
      try {
        const scriptPath = join(work, "repl.ts");
        const codePath = join(work, "code.js");
        writeFileSync(scriptPath, REPL_CHILD);
        writeFileSync(codePath, code);
        const child = Bun.spawn([process.execPath, scriptPath, codePath], { cwd: work, stdin: "pipe", stdout: "pipe", stderr: "pipe", env: { PATH: processEnvironment()["PATH"] ?? "", APPIFACT_ARTIFACT_URL: meta.url } });
        const timer = setTimeout(() => child.kill(), timeout * 1000);
        const abort = (): void => void child.kill();
        context.signal.addEventListener("abort", abort, { once: true });
        const output: string[] = [];
        let outcome: { ok: boolean; value?: unknown; error?: string } | undefined;
        let size = 0;
        const stderr = new Response(child.stderr).text();
        const decoder = new TextDecoder();
        let buffer = "";
        const handle = async (line: string): Promise<void> => {
          if (line.startsWith(RESULT)) {
            outcome = JSON.parse(line.slice(RESULT.length)) as typeof outcome;
          } else if (line.startsWith(FRAME)) {
            const frame = JSON.parse(line.slice(FRAME.length)) as ReplFrame;
            let reply: Record<string, unknown>;
            try {
              reply = { id: frame.id, ok: true, result: replVerb(store, meta, frame, context) };
            } catch (failure) {
              reply = { id: frame.id, ok: false, error: failure instanceof ToolError ? failure.message : failure instanceof Error ? failure.message : String(failure) };
            }
            child.stdin.write(JSON.stringify(reply) + "\n");
            await child.stdin.flush();
          } else if (size < OUTPUT_CAP) {
            output.push(line);
            size += line.length + 1;
          }
        };
        for await (const chunk of child.stdout as unknown as AsyncIterable<Uint8Array>) {
          buffer += decoder.decode(chunk, { stream: true });
          let index = buffer.indexOf("\n");
          while (index >= 0) {
            const line = buffer.slice(0, index);
            buffer = buffer.slice(index + 1);
            if (line !== "") await handle(line);
            index = buffer.indexOf("\n");
          }
        }
        if (buffer !== "") await handle(buffer);
        await child.exited;
        clearTimeout(timer);
        context.signal.removeEventListener("abort", abort);
        const errors = (await stderr).trim();
        if (outcome === undefined) throw new ToolError("repl_failed", context.signal.aborted ? "REPL was cancelled." : "REPL ended without a result (timeout " + String(timeout) + " s or crash)." + (errors === "" ? "" : "\n" + errors.slice(0, 2000)));
        if (!outcome.ok) throw new ToolError("repl_error", outcome.error ?? "REPL code failed.");
        let text = (output.length === 0 ? "" : output.join("\n") + "\n") + JSON.stringify(outcome.value, null, 2);
        if (text.length > OUTPUT_CAP) text = text.slice(0, OUTPUT_CAP) + "\n… wynik ucięty do " + String(OUTPUT_CAP) + " znaków.";
        return conversationResult(APPIFACT_REPL, [{ key: "artefakt", value: meta.id }], text, { value: outcome.value, logs: output });
      } finally {
        rmSync(work, { recursive: true, force: true });
      }
    },
  };
}

function createReadWidgetContextTool(ports: ArtifactPorts): ToolDefinition {
  return {
    name: READ_WIDGET_CONTEXT,
    title: "Kontekst widżetu",
    description:
      "Odczytuje kontekst widżetu zapisany przez interfejs: zaznaczenie, stan formularza i dane widoku, na które użytkownik patrzy.\n\n" +
      "# Instrukcje\n" +
      "- widget to nazwa widżetu; bez niego zwracany jest widżet o najnowszym kontekście.\n" +
      "- Brak kontekstu daje wynik pusty, a nie błąd.\n\n" +
      "NIE zmienia danych.\n\n" +
      "Przykład: widget „tabela-zadan”.",
    inputSchema: { type: "object", properties: { widget: { type: "string", description: "Nazwa widżetu." } }, additionalProperties: false },
    sideEffects: "read",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async run(input, context) {
      const store = new ArtifactStore(ports.root(), () => context.clock.now());
      const widget = textField(input, "widget", { max: 100 });
      const found = store.widgetContext(widget === "" ? undefined : widget);
      if (found === undefined) return conversationResult(READ_WIDGET_CONTEXT, [{ key: "widget", value: widget || "—" }], "Brak kontekstu widżetu" + (widget === "" ? "." : " " + widget + "."), { found: false });
      return conversationResult(READ_WIDGET_CONTEXT, [{ key: "widget", value: found.widget }], JSON.stringify(found.context, null, 2), { found: true, ...found });
    },
  };
}

/** Narzędzia artefaktów. */
function artifactTools(ports: ArtifactPorts): ToolDefinition[] {
  return [createArtifactTool(ports), createArtifactDataTool(ports), createArtifactCommentsTool(ports), createArtifactCheckTool(ports), createAppifactReplTool(ports), createReadWidgetContextTool(ports)];
}

export { artifactTools, dbOperation };
export type { ArtifactPorts };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
