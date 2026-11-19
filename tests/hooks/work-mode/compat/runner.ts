// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Uruchamia zapisane przypadki na adapterach modułów i zwraca wyniki w postaci porównywalnej z
// wynikami oryginału w Pythonie.

import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PythonFloat, isPyDict, parsePythonJson, pythonDumps } from "../../../../src/hooks/danaco/work-mode/python-value.ts";
import type { PyValue } from "../../../../src/hooks/danaco/work-mode/python-value.ts";

type CaseResult = Record<string, PyValue>;
interface Adapters {
  readonly ADAPTERS: Record<string, (args: any[], item: any, sandbox: string, env: Record<string, string>) => unknown>;
  readonly errorName?: (error: Error) => string;
  readonly errorText?: (error: Error) => string;
}

function substitute(value: PyValue, sandbox: string): PyValue {
  if (typeof value === "string") return value.replaceAll("{SB}", sandbox);
  if (Array.isArray(value)) return value.map((item) => substitute(item, sandbox));
  if (isPyDict(value)) {
    const result: Record<string, PyValue> = {};
    for (const [key, item] of Object.entries(value)) result[key.replaceAll("{SB}", sandbox)] = substitute(item, sandbox);
    return result;
  }
  return value;
}

function plain(value: unknown): PyValue {
  if (value instanceof Map) {
    const result: Record<string, PyValue> = {};
    for (const [key, item] of value.entries()) result[String(key)] = plain(item);
    return result;
  }
  if (Array.isArray(value)) return value.map((item) => plain(item));
  if (value === undefined) return null;
  if (value !== null && typeof value === "object" && !(value instanceof PythonFloat)) {
    const result: Record<string, PyValue> = {};
    for (const [key, item] of Object.entries(value)) result[key] = plain(item);
    return result;
  }
  return value as PyValue;
}

/** Wykonuje przypadki po kolei, każdy w osobnym podkatalogu katalogu `root` o nazwie równej numerowi przypadku; zwraca wyniki w tej samej kolejności. */
async function runCases(adapters: Adapters, cases: PyValue[], root: string): Promise<CaseResult[]> {
  const results: CaseResult[] = [];
  for (const [index, raw] of cases.entries()) {
    const sandbox = join(root, String(index));
    rmSync(sandbox, { recursive: true, force: true });
    mkdirSync(sandbox, { recursive: true });
    const item = substitute(raw, sandbox) as Record<string, PyValue>;
    for (const relative of (item["dirs"] ?? []) as string[]) mkdirSync(join(sandbox, relative), { recursive: true });
    for (const [relative, content] of Object.entries((item["files"] ?? {}) as Record<string, PyValue>)) {
      const target = join(sandbox, relative);
      mkdirSync(dirname(target), { recursive: true });
      if (isPyDict(content) && "bytes_hex" in content) writeFileSync(target, Buffer.from(content["bytes_hex"] as string, "hex"));
      else writeFileSync(target, content as string, "utf-8");
      if (((item["executable"] ?? []) as string[]).includes(relative)) chmodSync(target, 0o755);
    }
    const env: Record<string, string> = { PATH: "/usr/bin:/bin", HOME: join(sandbox, "home"), TZ: "UTC", LANG: "C.UTF-8" };
    for (const [key, value] of Object.entries((item["env"] ?? {}) as Record<string, string>)) env[key] = value;
    for (const command of (item["setup"] ?? []) as string[]) {
      const done = spawnSync("bash", ["-c", command], { cwd: sandbox, env: env as NodeJS.ProcessEnv });
      if (done.status !== 0) throw new Error(`setup failed: ${command} ${String(done.stderr)}`);
    }
    const args = (item["args"] ?? []) as PyValue[];
    const entry: CaseResult = { id: (item["id"] ?? index) as PyValue };
    try {
      entry["ret"] = plain(await adapters.ADAPTERS[item["fn"] as string]?.(args, item, sandbox, env));
    } catch (failure) {
      const error = failure as Error;
      entry["error"] = adapters.errorName ? adapters.errorName(error) : error.name;
      entry["message"] = adapters.errorText ? adapters.errorText(error) : error.message;
    }
    entry["args"] = args;
    const after: Record<string, PyValue> = {};
    for (const relative of (item["read"] ?? []) as string[]) {
      const target = join(sandbox, relative);
      if (existsSync(target)) after[relative] = new TextDecoder("utf-8", { fatal: false }).decode(readFileSync(target));
    }
    if (Object.keys(after).length > 0) entry["files_after"] = after;
    const calls = join(sandbox, "stub.json.calls");
    if (existsSync(calls)) entry["gateway_calls"] = readFileSync(calls, "utf-8").split("\n").filter((line) => line.trim()).map((line) => parsePythonJson(line));
    results.push(entry);
  }
  return results;
}

/** Serwer widoku kont bramy, który odpowiada zapisaną odpowiedzią przypadku wskazanego pierwszym segmentem ścieżki. */
function startGatewayServer(cases: PyValue[]): { port: number; stop(): void } {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const index = Number(new URL(request.url).pathname.split("/")[1]);
      const spec = (cases[index] as Record<string, PyValue> | undefined)?.["gateway"] as Record<string, PyValue> | undefined;
      if (!spec) return new Response(null, { status: 404 });
      if (spec["redirect"]) return new Response(null, { status: 302, headers: { Location: String(spec["redirect"]) } });
      return new Response(String(spec["body"] ?? ""), { status: Number(spec["status"] ?? 200), headers: { "Content-Type": "application/json" } });
    },
  });
  return { port: server.port as number, stop: () => void server.stop(true) };
}

/** Ujednolica wartości zależne od chwili i ścieżki: katalog roboczy, czas lokalny w ISO i znacznik `RRRRMMDD-GGMMSS`. */
function normalize(value: PyValue, root: string): PyValue {
  const text = pythonDumps(value, false, false).replaceAll(root, "<ROOT>");
  const flattened = text.replace(/\d{8}-\d{6}/g, "<TS>").replace(/\d{4}-\d{2}-\d{2}T\d\d:\d\d:\d\d(?:[+-]\d\d:\d\d|Z)/g, "<ISO>");
  return unwrapFloats(parsePythonJson(flattened));
}

/** Wartości zwrócone jako `float` i jako liczba całkowita o tej samej wartości są w wynikach równe; ich zapis w plikach porównuje się jako tekst. */
function unwrapFloats(value: PyValue): PyValue {
  if (value instanceof PythonFloat) return value.value;
  if (Array.isArray(value)) return value.map((item) => unwrapFloats(item));
  if (isPyDict(value)) {
    const result: Record<string, PyValue> = {};
    for (const [key, item] of Object.entries(value)) result[key] = unwrapFloats(item);
    return result;
  }
  return value;
}

export { runCases, startGatewayServer, normalize };
export type { Adapters, CaseResult };
