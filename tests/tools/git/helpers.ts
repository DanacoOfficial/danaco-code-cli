// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Pomoce testów podsystemu git: repozytorium tymczasowe w katalogu TMPDIR, kontekst narzędzia
// z bramką uprawnień i zegarem systemowym oraz wywołanie narzędzia przez rejestr.

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { resolveConfig } from "../../../src/config/index.ts";
import { systemClock } from "../../../src/shared/index.ts";
import { ToolError, ToolRegistry } from "../../../src/tools/tool.ts";
import type { PermissionDecision, ToolContext, ToolResult } from "../../../src/tools/tool.ts";
import { GitRunner, readGitSettings, registerGit } from "../../../src/tools/git/index.ts";
import type { GitSettings } from "../../../src/tools/git/index.ts";

/** Jawne środowisko testu: wyłącznie katalogi programów hosta, bez ustawień i zmiennych git. */
const CLEAN_ENV: Record<string, string | undefined> = { PATH: "/usr/local/bin:/usr/bin:/bin" };

/** Uruchamia git w katalogu i zwraca stdout; `check` kontroluje błąd przy niezerowym kodzie. */
function git(root: string, args: string[], check = true): string {
  const done = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", env: { ...CLEAN_ENV, HOME: dirname(root), GIT_CONFIG_NOSYSTEM: "1" } as NodeJS.ProcessEnv });
  if (check && done.status !== 0) throw new Error("git " + args.join(" ") + " failed: " + done.stderr);
  return done.stdout;
}

/** Zapisuje plik w repozytorium, tworząc katalogi; zwraca ścieżkę. */
function write(root: string, name: string, text: string): string {
  const path = join(root, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, "utf8");
  return path;
}

/** Repozytorium testowe: korzeń, katalog sesji, katalog bazowy i sprzątanie. */
interface Fixture {
  base: string;
  root: string;
  session: string;
  env: Record<string, string | undefined>;
  settings: GitSettings;
  runner: GitRunner;
  context: ToolContext;
  registry: ToolRegistry;
  decision: PermissionDecision;
  requests: Record<string, unknown>[];
  cleanup(): void;
}

/** Tworzy repozytorium na gałęzi `work` z jedną rewizją (dwa pliki tekstowe) i kontekst narzędzia. */
function makeFixture(extraEnv: Record<string, string> = {}, branch = "work"): Fixture {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "danaco-git-")));
  const root = join(base, "repo");
  const session = join(base, "session");
  mkdirSync(root);
  mkdirSync(session);
  git(root, ["init", "-q", "-b", branch]);
  git(root, ["config", "user.name", "Test User"]);
  git(root, ["config", "user.email", "test@example.org"]);
  git(root, ["config", "commit.gpgsign", "false"]);
  write(root, "a.txt", "one\ntwo\n");
  write(root, "src/b.py", "print(1)\n");
  git(root, ["add", "--all"]);
  git(root, ["commit", "-q", "-m", "feat(core): initial"]);
  const env = { ...CLEAN_ENV, HOME: base, TMPDIR: base, ...extraEnv };
  const settings = readGitSettings(env);
  const runner = new GitRunner(settings, systemClock, env);
  const fixture: Fixture = {
    base, root, session, env, settings, runner, decision: { behavior: "allow" }, requests: [],
    registry: new ToolRegistry(),
    context: {
      config: resolveConfig({}), env, clock: systemClock, signal: new AbortController().signal, cwd: root, session: { dir: session, id: "test" },
      emit: () => {},
      permission: async (request) => {
        fixture.requests.push(request as unknown as Record<string, unknown>);
        return fixture.decision;
      },
    },
    cleanup: () => rmSync(base, { recursive: true, force: true }),
  };
  registerGit(fixture.registry);
  return fixture;
}

/** Wywołuje narzędzie przez rejestr; zwraca wynik albo błąd narzędzia. */
async function call(fixture: Fixture, name: string, input: Record<string, unknown> = {}): Promise<{ result?: ToolResult; error?: ToolError }> {
  const outcome = await fixture.registry.call(name, { repo: fixture.root, ...input }, fixture.context);
  return outcome.ok ? { result: outcome.value } : { error: outcome.error };
}

/** Oczekuje błędu narzędzia z podanym kodem i zwraca go. */
async function expectError(promise: Promise<unknown>, code?: string): Promise<ToolError> {
  try {
    await promise;
  } catch (failure) {
    if (!(failure instanceof ToolError)) throw failure;
    if (code !== undefined && failure.code !== code) throw new Error("expected code " + code + ", received " + failure.code + ": " + failure.message);
    return failure;
  }
  throw new Error("expected a ToolError" + (code ? " with code " + code : ""));
}

export { git, write, makeFixture, call, expectError, CLEAN_ENV };
export type { Fixture };
