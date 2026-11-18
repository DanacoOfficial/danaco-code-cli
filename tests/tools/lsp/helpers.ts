// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Funkcje wspólne testów podsystemu lsp: projekt tymczasowy ze znacznikiem, kontekst narzędzia,
// pula z serwerem próbnym, wywołanie narzędzia przez rejestr i odczyt tekstu wyniku.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { ToolRegistry } from "../../../src/tools/tool.ts";
import type { PermissionDecision, ToolContext, ToolResult } from "../../../src/tools/tool.ts";
import { ToolError } from "../../../src/tools/tool.ts";
import { resolveConfig } from "../../../src/config/index.ts";
import type { EnvSource } from "../../../src/config/index.ts";
import { systemClock } from "../../../src/shared/index.ts";
import { Pool } from "../../../src/tools/lsp/pool.ts";
import { LspClient } from "../../../src/tools/lsp/client.ts";
import { createLspTools } from "../../../src/tools/lsp/index.ts";
import { readLspSettings } from "../../../src/tools/lsp/settings.ts";
import type { LocalContext } from "../../../src/tools/lsp/symbols-index.ts";
import type { OperationDeps } from "../../../src/tools/lsp/operation.ts";

/** Ścieżka serwera próbnego. */
const FAKE_SERVER = path.join(import.meta.dir, "fake-server.ts");
/** Polecenie serwera próbnego. */
const FAKE_COMMAND: string[] = [process.execPath, FAKE_SERVER];
/** Moduł próbny Pythona jak w pierwowzorze. */
const SAMPLE = '"""Sample module."""\n\n\nclass Alpha:\n    """Class."""\n\n    LIMIT = 3\n\n    def run(self, value, *rest, key=None):\n        return value\n\n\nasync def load(path):\n    return path\n\n\nMAX_SIZE = 10\nname = "x"\n';

/** Jawne środowisko testów: PATH, HOME i TMPDIR hosta; `withEnv` dokłada zmienne na czas testu. */
const TEST_ENV: EnvSource = { PATH: Bun.env["PATH"] ?? "", HOME: os.homedir(), TMPDIR: os.tmpdir() };

/** Zapisuje plik w projekcie, tworząc katalogi. */
function write(root: string, name: string, text: string): string {
  const target = path.join(root, name);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, text);
  return target;
}

/** Projekt tymczasowy: `pyproject.toml`, moduł Pythona, plik JS i katalog pomijany. */
interface Project {
  base: string;
  root: string;
  session: string;
  module: string;
  cleanup(): void;
}

/** Tworzy projekt tymczasowy w katalogu systemu. */
function makeProject(): Project {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "danaco-lsp-")));
  const root = path.join(base, "project");
  const session = path.join(base, "session");
  fs.mkdirSync(root);
  fs.mkdirSync(session);
  write(root, "pyproject.toml", "[project]\nname = 'sample'\n");
  const module = write(root, "pkg/sample.py", SAMPLE);
  write(root, "pkg/other.py", "from pkg.sample import Alpha\n\nvalue = Alpha()\nvalue.run(1)\n");
  write(root, "web/app.js", "export class Widget {}\nexport function render() {}\nconst helper = (a) => a;\nconst LIMIT = 5;\n");
  write(root, "web/ignored/node_modules/lib.js", "function hidden() {}\n");
  return { base, root, session, module, cleanup: () => fs.rmSync(base, { recursive: true, force: true }) };
}

/** Kontekst narzędzia z katalogiem roboczym projektu i podaną decyzją uprawnień. */
function makeContext(cwd: string, decision: PermissionDecision["behavior"] = "allow", permissions: unknown[] = []): ToolContext {
  return {
    config: resolveConfig({}),
    env: TEST_ENV,
    clock: systemClock,
    signal: new AbortController().signal,
    cwd,
    session: { dir: cwd, id: "test" },
    emit: () => {},
    permission: async (request) => {
      permissions.push(request);
      return { behavior: decision };
    },
  };
}

/** Ustawienia z aktualnego środowiska testów. */
function settings() {
  return readLspSettings(TEST_ENV);
}

/** Kontekst analizy lokalnej dla projektu. */
function localContext(cwd: string, execAllowed = true): LocalContext {
  return { settings: settings(), cwd, env: TEST_ENV, execAllowed };
}

/** Opcje puli próbnej: polecenie serwera i odbiorca zdarzeń. */
interface FakePoolOptions {
  command?: string[];
  onEvent?: (event: { event: string; language: string; server: string }) => void;
}

/** Pula z serwerem próbnym dla Pythona i brakiem serwerów dla pozostałych języków. */
function fakePool(options: FakePoolOptions = {}): Pool {
  const command = options.command ?? FAKE_COMMAND;
  const base = {
    clock: systemClock,
    env: TEST_ENV,
    settings,
    which: (name: string) => (name === "pyright-langserver" ? process.execPath : null),
    factory: (_command: readonly string[], root: string) => new LspClient(command, root, { clock: systemClock, env: TEST_ENV, settings: settings() }),
  };
  return new Pool(options.onEvent === undefined ? base : { ...base, onEvent: options.onEvent });
}

/** Pula bez żadnego serwera języka (analiza lokalna). */
function emptyPool(): Pool {
  return new Pool({ clock: systemClock, env: TEST_ENV, settings, which: () => null });
}

/** Zależności operacji na podanej puli. */
function deps(cwd: string, pool: Pool, execAllowed = true, servers = true): OperationDeps {
  return { settings: settings(), cwd, env: TEST_ENV, pool, which: (command) => (servers && command === "pyright-langserver" ? process.execPath : null), execAllowed: async () => execAllowed };
}

/** Wywołuje narzędzie przez rejestr; zwraca wynik albo błąd narzędzia. */
async function call(pool: Pool | undefined, name: string, input: Record<string, unknown>, context: ToolContext): Promise<{ result?: ToolResult; error?: ToolError }> {
  const registry = new ToolRegistry();
  const tools = createLspTools(pool === undefined ? { which: () => null } : { pool, which: (command) => (command === "pyright-langserver" ? process.execPath : null) });
  for (const tool of tools) registry.register(tool);
  const outcome = await registry.call(name, input, context);
  return outcome.ok ? { result: outcome.value } : { error: outcome.error };
}

/** Tekst wyniku albo pusty napis. */
function textOf(outcome: { result?: ToolResult; error?: ToolError }): string {
  return outcome.result?.text ?? "";
}

/** Czeka na spełnienie warunku przez odpytywanie. */
async function waitFor(condition: () => boolean, ms = 10_000): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (condition()) return true;
    await Bun.sleep(25);
  }
  return condition();
}

/** Ustawia zmienne w środowisku testów na czas testu; zwraca funkcję przywracającą. */
function withEnv(values: Record<string, string | undefined>): () => void {
  const previous: Record<string, string | undefined> = {};
  for (const [name, value] of Object.entries(values)) {
    previous[name] = TEST_ENV[name];
    if (value === undefined) delete TEST_ENV[name];
    else TEST_ENV[name] = value;
  }
  return () => {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete TEST_ENV[name];
      else TEST_ENV[name] = value;
    }
  };
}

export { FAKE_SERVER, FAKE_COMMAND, SAMPLE, TEST_ENV, write, makeProject, makeContext, settings, localContext, fakePool, emptyPool, deps, call, textOf, waitFor, withEnv, ToolError };
export type { Project };
