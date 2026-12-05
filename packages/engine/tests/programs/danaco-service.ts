// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/programs/danaco-service.ts
// Responsibility:   Tymczasowa lokalna usługa programów Danaco dla testów wbudowanego połączenia MCP. Usługa działa tylko przez czas testu i zachowuje się zgodnie z kontraktem serwera MCP Danaco: odpowiada na inicjalizację w wariancie strumieniowym HTTP, podaje wykaz narzędzi (wyszukiwanie, katalog, opis i uruchamianie programów oraz narzędzie kategorii), a narzędzie ProgramsRun wykonuje polecenie bash z katalogami wejściowym i wynikowym na dysku usługi. Dodatkowo usługa udostępnia punkt przekazywania plików, który Code CLI wykorzystuje do wysyłania plików wejściowych i pobierania wyników. Każde żądanie wymaga nagłówka Authorization z kluczem użytkownika; inny klucz kończy się odpowiedzią o kodzie 401.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";

interface DanacoServiceOptions {
  token: string;
  files?: boolean;
}

interface DanacoService {
  url: string;
  root: string;
  calls: string[];
  authorizations: string[];
  openTransfers(): number;
  stop(): void;
}

function listFiles(directory: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...listFiles(path));
    else found.push(path);
  }
  return found.sort();
}

function toolList() {
  const object = { type: "object", properties: {} };
  return [
    { name: "SearchPrograms", description: "Wyszukuje programy.", inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] }, annotations: { readOnlyHint: true } },
    { name: "ProgramsCatalog", description: "Przegląda katalog.", inputSchema: object, annotations: { readOnlyHint: true } },
    { name: "ProgramsDescribe", description: "Zwraca kartę programu.", inputSchema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] }, annotations: { readOnlyHint: true } },
    {
      name: "ProgramsRun",
      description: "Uruchamia programy.",
      inputSchema: {
        type: "object",
        properties: { command: { type: "string" }, files: { type: "array", items: { type: "string" } }, results_dir: { type: "string" }, timeout_s: { type: "integer" } },
        required: ["command"],
      },
      annotations: { readOnlyHint: false },
    },
    { name: "ProgramsCode", description: "Programy do budowy aplikacji.", inputSchema: object, annotations: { readOnlyHint: true } },
  ];
}

async function runProgram(root: string, args: Record<string, unknown>, counter: number) {
  const started = Date.now();
  const jobRoot = mkdtempSync(join(root, "job-"));
  const input = join(jobRoot, "input");
  const output = join(jobRoot, "output");
  mkdirSync(input);
  mkdirSync(output);
  for (const file of (args["files"] as string[] | undefined) ?? []) symlinkSync(file, join(input, basename(file)));
  const results = typeof args["results_dir"] === "string" ? args["results_dir"] : join(root, "default-results", String(counter));
  const process = Bun.spawn(["bash", "-c", String(args["command"])], { cwd: output, env: { ...Bun.env, INPUT_DIR: input, OUTPUT_DIR: output }, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([new Response(process.stdout).text(), new Response(process.stderr).text(), process.exited]);
  mkdirSync(results, { recursive: true });
  cpSync(output, results, { recursive: true });
  const files = listFiles(results);
  const text = [`Zadanie job-${counter}: kod wyjścia ${code}.`, stdout.trim() === "" ? "" : `--- stdout ---\n${stdout.trim()}`, stderr.trim() === "" ? "" : `--- stderr ---\n${stderr.trim()}`, `Wyniki: ${files.length} plików w ${results}`, ...files.map((file) => `- ${file}`)]
    .filter((line) => line !== "")
    .join("\n");
  rmSync(jobRoot, { recursive: true, force: true });
  const structured = { type: code === 0 ? "success" : "error", message: text, exitCode: code, durationMs: Date.now() - started, bytes: 0, truncated: false, stdoutPath: null, stderrPath: null, resultsDir: results, files, job: `job-${counter}` };
  return { content: [{ type: "text", text }], structuredContent: structured, isError: code !== 0 };
}

/**
 * Uruchamia tymczasową usługę programów Danaco na wolnym porcie pętli zwrotnej.
 *
 * @param options Klucz użytkownika akceptowany przez usługę oraz informacja, czy usługa obsługuje przekazywanie plików.
 * @returns Uchwyt usługi z adresem bazowym interfejsu, rejestrem wywołań i metodą zatrzymania.
 */
function startDanacoService(options: DanacoServiceOptions): DanacoService {
  const root = mkdtempSync(join(tmpdir(), "danaco-service-"));
  const calls: string[] = [];
  const authorizations: string[] = [];
  const transfers = new Map<string, string>();
  let counter = 0;
  const unauthorized = () => new Response(JSON.stringify({ error: "unauthorized" }), { status: 401, headers: { "content-type": "application/json" } });

  async function files(request: Request, path: string[]): Promise<Response> {
    if (options.files !== true) return new Response("not found", { status: 404 });
    if (request.method === "POST" && path.length === 1) {
      const id = `t${++counter}`;
      const base = join(root, "transfers", id);
      mkdirSync(join(base, "input"), { recursive: true });
      mkdirSync(join(base, "results"), { recursive: true });
      transfers.set(id, base);
      return Response.json({ id, inputDir: join(base, "input"), resultsDir: join(base, "results") }, { status: 201 });
    }
    const base = transfers.get(path[1] ?? "");
    if (base === undefined) return new Response("unknown transfer", { status: 404 });
    if (request.method === "DELETE") {
      rmSync(base, { recursive: true, force: true });
      transfers.delete(path[1] ?? "");
      return new Response(null, { status: 204 });
    }
    const rest = path.slice(3).map(decodeURIComponent);
    if (request.method === "PUT" && path[2] === "input") {
      const trailing = new URL(request.url).pathname.endsWith("/");
      const destination = resolve(base, "input", ...rest.filter((part) => part !== ""));
      if (relative(join(base, "input"), destination).startsWith("..")) return new Response("forbidden", { status: 403 });
      if (trailing) mkdirSync(destination, { recursive: true });
      else {
        mkdirSync(dirname(destination), { recursive: true });
        await Bun.write(destination, request);
      }
      return new Response(null, { status: 204 });
    }
    if (request.method === "GET" && path[2] === "results" && rest.length === 0) {
      const results = join(base, "results");
      return Response.json({ files: listFiles(results).map((file) => ({ path: relative(results, file).split("/").join("/"), size: statSync(file).size })) });
    }
    if (request.method === "GET" && path[2] === "results") {
      const file = join(base, "results", ...rest);
      return existsSync(file) ? new Response(Bun.file(file)) : new Response("missing", { status: 404 });
    }
    return new Response("not found", { status: 404 });
  }

  async function mcp(request: Request): Promise<Response> {
    if (request.method !== "POST") return new Response("method not allowed", { status: 405 });
    const message = (await request.json()) as { id?: number; method: string; params?: Record<string, unknown> };
    calls.push(message.method);
    if (message.id === undefined) return new Response(null, { status: 202 });
    const reply = (result: unknown, headers: Record<string, string> = {}) => Response.json({ jsonrpc: "2.0", id: message.id, result }, { headers });
    if (message.method === "initialize") {
      return reply({ protocolVersion: message.params?.["protocolVersion"], capabilities: { tools: { listChanged: false } }, serverInfo: { name: "Danaco", version: "4.1.0" } }, { "mcp-session-id": "sesja-testowa" });
    }
    if (message.method === "tools/list") return reply({ tools: toolList() });
    if (message.method === "tools/call") {
      const name = String(message.params?.["name"]);
      const args = (message.params?.["arguments"] ?? {}) as Record<string, unknown>;
      calls.push(`call:${name}`);
      if (name === "ProgramsRun") return reply(await runProgram(root, args, ++counter));
      return reply({ content: [{ type: "text", text: `wynik ${name}` }] });
    }
    return Response.json({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not found" } });
  }

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const authorization = request.headers.get("authorization") ?? "";
      authorizations.push(authorization);
      if (authorization !== `Bearer ${options.token}`) return unauthorized();
      const path = new URL(request.url).pathname.split("/").filter((part) => part !== "");
      if (path[0] !== "v1" || path[1] !== "code") return new Response("not found", { status: 404 });
      if (path[2] === "files") return files(request, path.slice(3));
      if (path[2] !== "mcp") return new Response("not found", { status: 404 });
      return mcp(request);
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    root,
    calls,
    authorizations,
    openTransfers: () => transfers.size,
    stop() {
      void server.stop(true);
      rmSync(root, { recursive: true, force: true });
    },
  };
}

export { startDanacoService };
export type { DanacoService };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
