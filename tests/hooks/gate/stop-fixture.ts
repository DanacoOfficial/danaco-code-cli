// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Środowisko testowe agentów Stop: przygotowanie katalogu przypadku, uruchomienie portu w Bun,
// migawka plików stanu i zamiana ścieżki katalogu na znacznik, wspólne dla porównania z
// pierwowzorem i testów.

import { lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { dirname, join } from "node:path";
import { brevityAgentHook, complianceAgentHook, requestAgentHook } from "../../../src/hooks/danaco/gate/index.ts";
import type { StopAgentDeps } from "../../../src/hooks/danaco/gate/index.ts";
import { ControlBase } from "../../../src/hooks/danaco/control-base.ts";
import type { HookRun } from "../../../src/hooks/danaco/hook-run.ts";
import { danacoMessages } from "../../../src/hooks/danaco/messages-source.ts";
import { stateDir } from "../../../src/hooks/danaco/work-mode/state.ts";
import { pythonJson } from "../../../src/shared/python-json.ts";

/** Agent Stop objęty przypadkiem. */
type StopAgent = "compliance" | "request" | "brevity";

/** Przypadek: agent, zdarzenie (obiekt albo surowy tekst), pliki, zmienne i zawartość pliku ról. */
interface StopCase {
  name: string;
  agent: StopAgent;
  event: unknown;
  files?: Record<string, string>;
  env?: Record<string, string>;
  role?: string;
}

/** Wynik przypadku po zamianie ścieżek na znaczniki. */
interface StopResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  files: Record<string, string>;
}

const ROOT_MARK = "<ROOT>";

function expand(text: string, root: string): string {
  return text.replaceAll(ROOT_MARK, root);
}

function contract(text: string, root: string): string {
  return text.replaceAll(root, ROOT_MARK);
}

/** Tekst zdarzenia przypadku z rozwiniętym znacznikiem. */
function eventPayload(stopCase: StopCase, root: string): string {
  const raw = typeof stopCase.event === "string" ? stopCase.event : JSON.stringify(stopCase.event);
  return expand(raw, root);
}

/** Tworzy katalog przypadku od nowa wraz z plikami, plikiem ról i katalogiem stanu. */
function prepareRoot(root: string, stopCase: StopCase): void {
  rmSync(root, { recursive: true, force: true });
  mkdirSync(join(root, "state"), { recursive: true });
  if (stopCase.role !== undefined) writeFileSync(join(root, "role.json"), stopCase.role);
  for (const [path, content] of Object.entries(stopCase.files ?? {})) {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    if (content.startsWith("base64:")) writeFileSync(target, Buffer.from(content.slice(7), "base64"));
    else writeFileSync(target, expand(content, root));
  }
}

/** Zmienne środowiska przypadku wspólne dla pierwowzoru i portu. */
function caseEnvironment(stopCase: StopCase, root: string): Record<string, string> {
  const env: Record<string, string> = { DANACO_WORK_STATE: join(root, "state"), HOME: join(root, "home") };
  for (const [name, value] of Object.entries(stopCase.env ?? {})) env[name] = expand(value, root);
  return env;
}

/** Uruchamia port agenta przypadku. */
function runPort(stopCase: StopCase, root: string): HookRun {
  const env = caseEnvironment(stopCase, root);
  const messages = danacoMessages();
  const fallback = join(root, "home", "state-fallback");
  const control = new ControlBase({ messages, switchStateDirectory: stateDir(env, fallback), random: () => 0.5 });
  const deps: StopAgentDeps = {
    env,
    messages,
    control,
    roleFile: join(root, "role.json"),
    processAccount: () => userInfo().username,
    stateFallbackDirectory: fallback,
  };
  const payload = eventPayload(stopCase, root);
  if (stopCase.agent === "compliance") return complianceAgentHook(payload, deps);
  if (stopCase.agent === "request") return requestAgentHook(payload, deps);
  return brevityAgentHook(payload, deps);
}

/** Migawka plików katalogu stanu: ścieżka względna i treść. */
function snapshot(root: string): Record<string, string> {
  const result: Record<string, string> = {};
  const walk = (path: string): void => {
    if (lstatSync(path).isDirectory()) {
      for (const name of readdirSync(path).sort()) walk(join(path, name));
      return;
    }
    result[contract(path, root)] = contract(readFileSync(path, "utf8"), root);
  };
  walk(join(root, "state"));
  return result;
}

/** Wynik portu w postaci porównywalnej z wynikiem pierwowzoru. */
function portResult(stopCase: StopCase, root: string): StopResult {
  const run = runPort(stopCase, root);
  return {
    stdout: run.output === undefined ? "" : contract(pythonJson(run.output, false, false), root),
    stderr: run.stderr === undefined ? "" : contract(run.stderr + "\n", root),
    exitCode: run.exitCode,
    files: snapshot(root),
  };
}

export { ROOT_MARK, contract, eventPayload, expand, portResult, prepareRoot, caseEnvironment, runPort, snapshot };
export type { StopAgent, StopCase, StopResult };
