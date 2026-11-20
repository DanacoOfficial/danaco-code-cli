// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Funkcje wspólne testów podsystemu shell: kontekst narzędzia z katalogiem tymczasowym, środowisko
// z krótkim czasem pierwszego planu i wywołanie narzędzia przez rejestr.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveConfig } from "../../../src/config/index.ts";
import { systemClock } from "../../../src/shared/index.ts";
import { ToolRegistry } from "../../../src/tools/tool.ts";
import type { PermissionDecision, ToolContext, ToolDefinition, ToolResult } from "../../../src/tools/tool.ts";
import type { ViewModel } from "../../../src/view/index.ts";
import { createShellTools, readShellSettings } from "../../../src/tools/shell/index.ts";
import type { ShellSettings } from "../../../src/tools/shell/index.ts";

/** Katalog tymczasowy testu. */
function tempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix + "-"));
}

/** Środowisko testowe: katalog zadań w `root`, czekanie Jobs najwyżej 1 s, bez TMPDIR z procesu. */
function testEnv(root: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    PATH: process.env["PATH"] ?? "/usr/bin:/bin",
    HOME: process.env["HOME"] ?? root,
    LANG: "C.UTF-8",
    TMPDIR: root,
    DANACO_SESSION: root,
    DANACO_TOOLS_SHELL_JOBS_DIR: path.join(root, "jobs"),
    DANACO_TOOLS_SHELL_JOBS_WAIT_MAX_S: "1",
    ...extra,
  };
}

/** Wynik narzędzia z tekstem zapasowym zawsze obecnym (pusty napis, gdy narzędzie go nie dało). */
type Called = ToolResult & { text: string };

/** Zestaw testowy: katalog, środowisko, ustawienia, kontekst, rejestr i wywołanie narzędzia. */
interface Harness {
  root: string;
  env: Record<string, string>;
  settings: ShellSettings;
  context: ToolContext;
  registry: ToolRegistry;
  emitted: ViewModel[];
  permission: (request: { tool: string; input: Record<string, unknown> }) => PermissionDecision;
  call(tool: string, input: Record<string, unknown>): Promise<Called>;
  callError(tool: string, input: Record<string, unknown>): Promise<{ code: string; message: string; hint: string }>;
  abort(): void;
  tools: ToolDefinition[];
}

/** Buduje zestaw testowy z osobnym katalogiem i sesją. */
function makeHarness(name: string, extra: Record<string, string> = {}): Harness {
  const root = tempDir("danaco-shell-" + name);
  const env = testEnv(root, extra);
  const settings = readShellSettings(env);
  const controller = new AbortController();
  const emitted: ViewModel[] = [];
  const harness: Harness = {
    root,
    env,
    settings,
    emitted,
    permission: () => ({ behavior: "allow" }),
    context: {
      config: resolveConfig({}),
      env,
      clock: systemClock,
      signal: controller.signal,
      cwd: root,
      session: { dir: root, id: "test-" + path.basename(root) },
      emit: (view) => emitted.push(view),
      permission: async (request) => harness.permission(request),
    },
    registry: new ToolRegistry(),
    tools: createShellTools(env),
    async call(tool, input) {
      const result = await harness.registry.call(tool, input, harness.context);
      if (!result.ok) throw result.error;
      return { ...result.value, text: result.value.text ?? "" };
    },
    async callError(tool, input) {
      const result = await harness.registry.call(tool, input, harness.context);
      if (result.ok) throw new Error("expected an error, got: " + result.value.text);
      return { code: result.error.code, message: result.error.message, hint: result.error.hint };
    },
    abort: () => controller.abort(),
  };
  for (const tool of harness.tools) harness.registry.register(tool);
  return harness;
}

/** Czeka, aż warunek będzie spełniony albo upłynie czas. */
async function waitUntil(condition: () => boolean, timeoutMs = 10000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("condition not met within " + timeoutMs + " ms");
}

/** Czeka podaną liczbę milisekund. */
function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Liczba otwartych deskryptorów bieżącego procesu (Linux); służy do wykrywania wycieków. */
function openDescriptors(): number {
  return fs.readdirSync("/proc/self/fd").length;
}

export { tempDir, testEnv, makeHarness, waitUntil, pause, openDescriptors };
export type { Harness, Called };
