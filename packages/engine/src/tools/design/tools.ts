// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/design/tools.ts
// Responsibility:   Narzędzia DesignSync i ClaudeDesign: odczyt i zapis projektów graficznych użytkownika w bramie (projekty, pliki, zasoby podglądu), z jednorazowym planem zatwierdzonym przez użytkownika dla zapisów wsadowych z katalogu lokalnego.
// Dependencies:     moduły tool, tools/conversation/common; biblioteka standardowa (node:fs, node:path) i Bun.Glob.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { ToolError } from "../tool.ts";
import type { ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { conversationResult, enumField, textField } from "../conversation/common.ts";

const DESIGN_SYNC = "DesignSync";
const CLAUDE_DESIGN = "ClaudeDesign";
const METHODS = ["list_projects", "get_project", "list_files", "get_file", "finalize_plan", "write_files", "delete_files", "register_assets", "unregister_assets", "create_project", "report_validate"] as const;
type DesignMethod = (typeof METHODS)[number];

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_FILES_PER_CALL = 200;
const MAX_TEXT_CHARS = 200_000;

/** Połączenie z punktami projektów graficznych bramy. */
interface DesignApi {
  request(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body: unknown, signal: AbortSignal): Promise<unknown>;
}

/** Porty hosta narzędzi projektowych. */
interface DesignPorts {
  /** Brama; brak oznacza błąd `unavailable`. */
  gateway?(): DesignApi;
}

/** Plan zatwierdzony przez użytkownika: wzorce zapisów i usunięć dla jednego projektu i katalogu lokalnego. */
interface DesignPlan {
  id: string;
  projectId: string;
  localDir: string;
  writes: string[];
  deletes: string[];
}

interface FileInput {
  path: string;
  localPath?: string;
  data?: string;
  encoding?: string;
  mimeType?: string;
}

const MIME: Readonly<Record<string, string>> = {
  html: "text/html",
  css: "text/css",
  js: "text/javascript",
  jsx: "text/javascript",
  json: "application/json",
  md: "text/markdown",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  txt: "text/plain",
  ts: "text/plain",
};

function mimeOf(path: string): string {
  const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  return MIME[extension] ?? "application/octet-stream";
}

/** Ścieżka względna w projekcie: bez `..`, bez ukośnika początkowego, bez znaków sterujących. */
function projectPath(value: string, field: string): string {
  const normalized = value.replace(/\\/g, "/");
  if (normalized === "" || normalized.startsWith("/") || normalized.split("/").some((part) => part === ".." || part === "") || /[\u0000-\u001f]/.test(normalized)) {
    throw new ToolError("invalid_argument", field + " must be a relative path inside the project without '..': " + value + ".");
  }
  return normalized;
}

function matches(patterns: readonly string[], path: string): boolean {
  return patterns.some((pattern) => new Bun.Glob(pattern).match(path));
}

function stringList(input: Record<string, unknown>, field: string, max = MAX_FILES_PER_CALL): string[] {
  const raw = input[field];
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.some((item) => typeof item !== "string" || item.trim() === "")) throw new ToolError("invalid_argument", field + " must be an array of non-empty strings.");
  if (raw.length > max) throw new ToolError("invalid_argument", field + " accepts at most " + String(max) + " items.");
  return (raw as string[]).map((item) => item.trim());
}

function inside(root: string, candidate: string): string {
  const path = resolve(root, candidate);
  const rel = relative(root, path);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) throw new ToolError("invalid_argument", "localPath leaves the local directory: " + candidate + ".");
  return path;
}

async function permit(context: ToolContext, tool: string, input: Record<string, unknown>, target: string): Promise<void> {
  const decision = await context.permission({ tool, sideEffects: "write", input, target });
  if (decision.behavior === "deny") throw new ToolError("permission_denied", decision.reason ?? tool + " was denied.");
}

async function call(ports: DesignPorts, method: "GET" | "POST" | "PUT" | "DELETE", path: string, body: unknown, signal: AbortSignal): Promise<unknown> {
  if (ports.gateway === undefined) throw new ToolError("unavailable", "The host has no gateway connection for design projects.", "Log in with danaco-code login or set DANACO_CODE_CLI_ACCESS_KEY.");
  try {
    return await ports.gateway().request(method, path, body, signal);
  } catch (failure) {
    if (failure instanceof ToolError) throw failure;
    const name = failure instanceof Error ? failure.name : "";
    const message = failure instanceof Error ? failure.message : String(failure);
    if (name === "CloudAuthError") throw new ToolError("unauthorized", message, "Ask the user to log in with `danaco-code login` (or set DANACO_CODE_CLI_ACCESS_KEY for headless sessions), then retry.");
    throw new ToolError(name === "CloudUnavailableError" ? "unavailable" : "gateway_error", message);
  }
}

const projectUrl = (id: string): string => "/v1/design/projects/" + encodeURIComponent(id);

function readFileInput(file: FileInput, plan: DesignPlan | undefined, context: ToolContext): { path: string; data: string; mime_type: string; bytes: number } {
  const path = projectPath(file.path, "files[].path");
  let bytes: Buffer;
  if (file.localPath !== undefined) {
    const root = plan?.localDir ?? context.cwd;
    const local = isAbsolute(file.localPath) ? file.localPath : inside(root, file.localPath);
    if (plan !== undefined && relative(plan.localDir, local).startsWith("..")) throw new ToolError("invalid_argument", "localPath is outside the approved directory " + plan.localDir + ".");
    if (!existsSync(local) || !statSync(local).isFile()) throw new ToolError("not_found", "Local file not found: " + local + ".");
    if (statSync(local).size > MAX_FILE_BYTES) throw new ToolError("too_large", local + " exceeds " + String(MAX_FILE_BYTES) + " bytes.");
    bytes = readFileSync(local);
  } else if (file.data !== undefined) {
    bytes = file.encoding === "base64" ? Buffer.from(file.data, "base64") : Buffer.from(file.data, "utf8");
    if (bytes.length > MAX_FILE_BYTES) throw new ToolError("too_large", path + " exceeds " + String(MAX_FILE_BYTES) + " bytes.");
  } else throw new ToolError("invalid_argument", "files[] entry " + path + " needs localPath or data.");
  return { path, data: bytes.toString("base64"), mime_type: file.mimeType ?? mimeOf(path), bytes: bytes.length };
}

function filesField(input: Record<string, unknown>): FileInput[] {
  const raw = input["files"];
  if (!Array.isArray(raw) || raw.length === 0) throw new ToolError("invalid_argument", "files must be a non-empty array.");
  if (raw.length > MAX_FILES_PER_CALL) throw new ToolError("invalid_argument", "files accepts at most " + String(MAX_FILES_PER_CALL) + " entries per call.");
  return raw.map((item, index) => {
    if (typeof item !== "object" || item === null) throw new ToolError("invalid_argument", "files[" + String(index) + "] must be an object.");
    const entry = item as Record<string, unknown>;
    const file: FileInput = { path: textField(entry, "path", { required: true, max: 500 }) };
    const localPath = textField(entry, "localPath", { max: 1000 });
    if (localPath !== "") file.localPath = localPath;
    if (typeof entry["data"] === "string") file.data = entry["data"];
    const encoding = textField(entry, "encoding", { max: 20 });
    if (encoding !== "") file.encoding = encoding;
    const mime = textField(entry, "mimeType", { max: 100 });
    if (mime !== "") file.mimeType = mime;
    return file;
  });
}

function createRunner(ports: DesignPorts): (method: DesignMethod, input: Record<string, unknown>, context: ToolContext) => Promise<ToolResult> {
  const plans = new Map<string, DesignPlan>();
  let counter = 0;
  const reply = (method: string, entries: { key: string; value: string }[], text: string, data: unknown): ToolResult => conversationResult(DESIGN_SYNC + " " + method, entries, text, data);
  const json = (method: string, entries: { key: string; value: string }[], data: unknown): ToolResult => reply(method, entries, JSON.stringify(data, null, 2), data);
  const planOf = (input: Record<string, unknown>, projectId: string): DesignPlan | undefined => {
    const id = textField(input, "planId", { max: 64 });
    if (id === "") return undefined;
    const plan = plans.get(id);
    if (plan === undefined) throw new ToolError("not_found", "Unknown planId " + id + "; call finalize_plan first.");
    if (plan.projectId !== projectId) throw new ToolError("invalid_argument", "planId " + id + " belongs to project " + plan.projectId + ".");
    return plan;
  };

  return async (method, input, context) => {
    const signal = context.signal;
    const project = (): string => textField(input, "projectId", { required: true, max: 200 });
    switch (method) {
      case "list_projects":
        return json(method, [], await call(ports, "GET", "/v1/design/projects", undefined, signal));
      case "get_project": {
        const id = project();
        return json(method, [{ key: "projekt", value: id }], await call(ports, "GET", projectUrl(id), undefined, signal));
      }
      case "list_files": {
        const id = project();
        const prefix = textField(input, "path", { max: 500 });
        const body = (await call(ports, "GET", projectUrl(id) + "/files" + (prefix === "" ? "" : "?path=" + encodeURIComponent(prefix)), undefined, signal)) as { files?: { path: string }[] } | undefined;
        const files = Array.isArray(body?.files) ? body.files : [];
        return reply(method, [{ key: "projekt", value: id }, { key: "pliki", value: String(files.length) }], files.length === 0 ? "Projekt nie ma plików" + (prefix === "" ? "." : " pod " + prefix + ".") : files.map((file) => file.path).join("\n"), body ?? { files });
      }
      case "get_file": {
        const id = project();
        const path = projectPath(textField(input, "path", { required: true, max: 500 }), "path");
        const body = (await call(ports, "GET", projectUrl(id) + "/files/content?path=" + encodeURIComponent(path), undefined, signal)) as { data?: string; mime_type?: string } | undefined;
        if (typeof body?.data !== "string") throw new ToolError("gateway_error", "The gateway returned no content for " + path + ".");
        const bytes = Buffer.from(body.data, "base64");
        const localDir = textField(input, "localDir", { max: 1000 });
        if (localDir !== "") {
          const target = join(isAbsolute(localDir) ? localDir : resolve(context.cwd, localDir), path);
          mkdirSync(dirname(target), { recursive: true });
          writeFileSync(target, bytes);
          return reply(method, [{ key: "plik", value: target }], "Zapisano " + target + " (" + String(bytes.length) + " B).", { path, local: target, bytes: bytes.length, mime_type: body.mime_type });
        }
        const text = bytes.toString("utf8");
        const binary = text.includes("\u0000") || /^image\/(png|jpeg|gif|webp)|^font\//.test(body.mime_type ?? "");
        if (binary || text.length > MAX_TEXT_CHARS) throw new ToolError("too_large", path + " is binary or longer than " + String(MAX_TEXT_CHARS) + " characters.", "Pass localDir to save it to disk.");
        return reply(method, [{ key: "plik", value: path }], text, { path, mime_type: body.mime_type, chars: text.length });
      }
      case "create_project": {
        const name = textField(input, "name", { required: true, max: 200 });
        await permit(context, DESIGN_SYNC, input, name);
        return json(method, [{ key: "nazwa", value: name }], await call(ports, "POST", "/v1/design/projects", { name }, signal));
      }
      case "finalize_plan": {
        const id = project();
        const writes = stringList(input, "writes");
        const deletes = stringList(input, "deletes");
        if (writes.length === 0 && deletes.length === 0) throw new ToolError("invalid_argument", "finalize_plan needs writes or deletes patterns.");
        const localDir = resolve(context.cwd, textField(input, "localDir", { required: true, max: 1000 }));
        if (!existsSync(localDir) || !statSync(localDir).isDirectory()) throw new ToolError("not_found", "localDir is not a directory: " + localDir + ".");
        await permit(context, DESIGN_SYNC, { ...input, summary: "Upload from " + localDir + " to project " + id + ": writes " + writes.join(", ") + "; deletes " + (deletes.join(", ") || "none") }, id);
        counter += 1;
        const plan: DesignPlan = { id: "plan-" + String(counter), projectId: id, localDir, writes, deletes };
        plans.set(plan.id, plan);
        return json(method, [{ key: "plan", value: plan.id }], { planId: plan.id, projectId: id, localDir, writes, deletes });
      }
      case "write_files": {
        const id = project();
        const plan = planOf(input, id);
        const files = filesField(input).map((file) => readFileInput(file, plan, context));
        if (plan !== undefined) for (const file of files) if (!matches(plan.writes, file.path)) throw new ToolError("outside_plan", file.path + " is not covered by the writes patterns of " + plan.id + ".", "Call finalize_plan again with a pattern that covers it.");
        if (plan === undefined) await permit(context, DESIGN_SYNC, { ...input, files: files.map((file) => file.path) }, id);
        const body = await call(ports, "POST", projectUrl(id) + "/files", { files }, signal);
        return reply(method, [{ key: "projekt", value: id }, { key: "pliki", value: String(files.length) }], "Zapisano " + String(files.length) + " plików (" + String(files.reduce((sum, file) => sum + file.bytes, 0)) + " B).", { written: files.map((file) => file.path), response: body });
      }
      case "delete_files": {
        const id = project();
        const plan = planOf(input, id);
        const paths = stringList(input, "paths").map((path) => projectPath(path, "paths[]"));
        if (paths.length === 0) throw new ToolError("invalid_argument", "paths must not be empty.");
        if (plan !== undefined) for (const path of paths) if (!matches(plan.deletes, path)) throw new ToolError("outside_plan", path + " is not covered by the deletes patterns of " + plan.id + ".");
        if (plan === undefined) await permit(context, DESIGN_SYNC, input, id);
        const body = await call(ports, "POST", projectUrl(id) + "/files/delete", { paths }, signal);
        return reply(method, [{ key: "projekt", value: id }], "Usunięto " + String(paths.length) + " plików.", { deleted: paths, response: body });
      }
      case "register_assets": {
        const id = project();
        const raw = input["assets"];
        if (!Array.isArray(raw) || raw.length === 0) throw new ToolError("invalid_argument", "assets must be a non-empty array.");
        const assets = raw.map((item) => {
          const asset = (item ?? {}) as Record<string, unknown>;
          const viewport = asset["viewport"] as { width?: unknown; height?: unknown } | undefined;
          if (viewport !== undefined && (typeof viewport.width !== "number" || (viewport.height !== undefined && typeof viewport.height !== "number"))) throw new ToolError("invalid_argument", "assets[].viewport needs a numeric width and optional height.");
          return { name: textField(asset, "name", { required: true, max: 200 }), path: projectPath(textField(asset, "path", { required: true, max: 500 }), "assets[].path"), subtitle: textField(asset, "subtitle", { max: 300 }), group: textField(asset, "group", { max: 200 }), ...(viewport === undefined ? {} : { viewport }) };
        });
        await permit(context, DESIGN_SYNC, input, id);
        return json(method, [{ key: "projekt", value: id }, { key: "zasoby", value: String(assets.length) }], await call(ports, "POST", projectUrl(id) + "/assets", { assets }, signal));
      }
      case "unregister_assets": {
        const id = project();
        const paths = stringList(input, "paths").map((path) => projectPath(path, "paths[]"));
        if (paths.length === 0) throw new ToolError("invalid_argument", "paths must not be empty.");
        await permit(context, DESIGN_SYNC, input, id);
        return json(method, [{ key: "projekt", value: id }], await call(ports, "POST", projectUrl(id) + "/assets/unregister", { paths }, signal));
      }
      case "report_validate": {
        const id = project();
        const counts = (input["counts"] ?? {}) as Record<string, unknown>;
        const fields = ["total", "bad", "thin", "variantsIdentical", "iterations"] as const;
        for (const field of fields) if (typeof counts[field] !== "number" || !Number.isInteger(counts[field]) || (counts[field] as number) < 0) throw new ToolError("invalid_argument", "counts." + field + " must be a non-negative integer.");
        return json(method, [{ key: "projekt", value: id }], await call(ports, "POST", projectUrl(id) + "/validate-report", { counts: Object.fromEntries(fields.map((field) => [field, counts[field]])) }, signal));
      }
    }
  };
}

const SYNC_SCHEMA = {
  method: { type: "string", enum: [...METHODS], description: "Operacja." },
  projectId: { type: "string", description: "Identyfikator projektu." },
  path: { type: "string", description: "Ścieżka pliku albo prefiks w projekcie." },
  writes: { type: "array", items: { type: "string" }, description: "Wzorce glob plików do zapisu (finalize_plan)." },
  deletes: { type: "array", items: { type: "string" }, description: "Wzorce glob plików do usunięcia (finalize_plan)." },
  planId: { type: "string", description: "Identyfikator planu zatwierdzonego przez użytkownika." },
  files: { type: "array", items: { type: "object" }, description: "Pliki do zapisu: {path, localPath | data, encoding?, mimeType?}." },
  paths: { type: "array", items: { type: "string" }, description: "Ścieżki do usunięcia albo wyrejestrowania." },
  name: { type: "string", description: "Nazwa nowego projektu." },
  assets: { type: "array", items: { type: "object" }, description: "Zasoby podglądu: {name, path, subtitle?, viewport?, group?}." },
  localDir: { type: "string", description: "Katalog lokalny: źródło zapisów (finalize_plan) albo cel zapisu pliku (get_file)." },
  counts: { type: "object", description: "Wyniki walidacji: total, bad, thin, variantsIdentical, iterations (report_validate)." },
} as const;

function createDesignSyncTool(run: ReturnType<typeof createRunner>): ToolDefinition {
  return {
    name: DESIGN_SYNC,
    title: "Synchronizacja projektów graficznych",
    description:
      "Czyta i zapisuje projekty graficzne użytkownika w bramie: projekty, pliki, zasoby podglądu i raport walidacji.\n\n" +
      "# Instrukcje\n" +
      "- method: list_projects, get_project, list_files, get_file, create_project, finalize_plan, write_files, delete_files, register_assets, unregister_assets, report_validate.\n" +
      "- Odczyty (list_projects, get_project, list_files, get_file) nie wymagają zgody; get_file z localDir zapisuje plik na dysk.\n" +
      "- finalize_plan pyta użytkownika raz o zgodę na wzorce writes i deletes dla projektu i katalogu localDir i zwraca planId; write_files i delete_files z planId nie pytają ponownie, ale tylko dla ścieżek pasujących do wzorców.\n" +
      "- Bez planId write_files, delete_files i pozostałe zmiany pytają o zgodę przy każdym wywołaniu.\n" +
      "- files[] podaje localPath (względem localDir planu) albo data (tekst albo base64 z encoding „base64”); do 200 plików i 20 MiB na plik.\n" +
      "- Błąd unauthorized przekaż użytkownikowi dosłownie: zawiera polecenie logowania.\n\n" +
      "NIE należy zapisywać do istniejącego projektu bez wyraźnej zgody użytkownika ani podawać planId z innego projektu.\n\n" +
      "Przykład: method „finalize_plan”, projectId „proj-1”, localDir „./ds-bundle”, writes [„components/**”], deletes [„components/**”].",
    inputSchema: { type: "object", properties: SYNC_SCHEMA, required: ["method"], additionalProperties: false },
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    async run(input, context) {
      return run(enumField(input, "method", METHODS), input, context);
    },
  };
}

function createClaudeDesignTool(run: ReturnType<typeof createRunner>): ToolDefinition {
  return {
    name: CLAUDE_DESIGN,
    title: "Projekty graficzne",
    description:
      "Ogólne wejście do projektów graficznych: wykonuje tę samą operację co DesignSync, z parametrami w polu arguments.\n\n" +
      "# Instrukcje\n" +
      "- operation to nazwa metody DesignSync (list_projects, get_project, list_files, get_file, create_project, finalize_plan, write_files, delete_files, register_assets, unregister_assets, report_validate).\n" +
      "- arguments to obiekt parametrów tej metody, tak jak w DesignSync.\n" +
      "- Zasady zgód i planów są identyczne jak w DesignSync.\n\n" +
      "NIE należy używać, gdy dostępne jest DesignSync z pełnym schematem parametrów.\n\n" +
      "Przykład: operation „get_project”, arguments {projectId: „proj-1”}.",
    inputSchema: {
      type: "object",
      properties: { operation: { type: "string", enum: [...METHODS], description: "Operacja." }, arguments: { type: "object", description: "Parametry operacji." } },
      required: ["operation"],
      additionalProperties: false,
    },
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    async run(input, context) {
      const operation = enumField(input, "operation", METHODS);
      const args = input["arguments"];
      if (args !== undefined && (typeof args !== "object" || args === null || Array.isArray(args))) throw new ToolError("invalid_argument", "arguments must be an object.");
      return run(operation, (args ?? {}) as Record<string, unknown>, context);
    },
  };
}

/** Narzędzia projektów graficznych; wspólny stan planów dla obu narzędzi. */
function designTools(ports: DesignPorts): ToolDefinition[] {
  const run = createRunner(ports);
  return [createDesignSyncTool(run), createClaudeDesignTool(run)];
}

export { designTools, matches, projectPath };
export type { DesignApi, DesignPorts };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
