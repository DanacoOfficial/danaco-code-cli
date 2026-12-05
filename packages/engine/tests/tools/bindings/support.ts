// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/bindings/support.ts
// Responsibility:   Moduł pomocniczy testów połączeń: katalog sesji, rejestr narzędzi Code CLI i odbiór zdarzeń doręczeń.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Delivered } from "@danaco-code-cli/engine/tools/native-adapter/contract.ts";
import { NativeSessions } from "@danaco-code-cli/engine/tools/native-adapter/session.ts";
import { createBuiltinRegistry, createToolContext, runBuiltinTool } from "@danaco-code-cli/engine/tools/registry.ts";
import type { ToolContext, ToolRegistry, ToolResult } from "@danaco-code-cli/engine/tools/tool.ts";

const SESSION_ID = "session-under-test";

/** Sesja testowa: wywołanie narzędzia przez rejestr Code CLI i oczekiwanie na zdarzenie wyniku. */
interface TestSession {
  dir: string;
  env: Record<string, string>;
  sessions: NativeSessions;
  registry: ToolRegistry;
  log: Delivered[];
  context(): ToolContext;
  call(name: string, input: Record<string, unknown>): Promise<ToolResult>;
  /** Wywołuje narzędzie natywne i zwraca tekst zdarzenia wyniku. */
  run(name: string, input: Record<string, unknown>): Promise<Delivered>;
  seen(matches: (delivered: Delivered) => boolean): Promise<Delivered>;
  close(): Promise<void>;
}

function openTestSession(extraEnv: (dir: string) => Record<string, string> = () => ({})): TestSession {
  const dir = mkdtempSync(join(tmpdir(), "danaco-bindings-"));
  const env: Record<string, string> = { PATH: process.env["PATH"] ?? "/usr/bin:/bin", HOME: dir, USER: "tester", ...extraEnv(dir) };
  const sessions = new NativeSessions();
  const log: Delivered[] = [];
  let waiters: Array<() => void> = [];
  const built = createBuiltinRegistry(env, sessions);
  if (!built.ok) throw built.error;
  const registry = built.value;
  const context = (): ToolContext =>
    createToolContext({ env, cwd: dir, signal: new AbortController().signal, session: { dir, id: SESSION_ID }, emit: () => {}, permission: async () => ({ behavior: "allow" }) });
  sessions.for(context()).subscribe((delivered) => {
    log.push(delivered);
    for (const waiter of waiters.splice(0, waiters.length)) waiter();
  });
  const seen = async (matches: (delivered: Delivered) => boolean): Promise<Delivered> => {
    for (;;) {
      const found = log.find(matches);
      if (found !== undefined) return found;
      await new Promise<void>((resolve) => waiters.push(resolve));
    }
  };
  const call = async (name: string, input: Record<string, unknown>): Promise<ToolResult> => {
    const result = await runBuiltinTool(registry, name, input, context());
    if (!result.ok) throw result.error;
    return result.value;
  };
  const run = async (name: string, input: Record<string, unknown>): Promise<Delivered> => {
    const receipt = await call(name, input);
    if (receipt.isError === true) throw new Error(receipt.text ?? "rejected");
    return seen((delivered) => delivered.event.type === "result" && delivered.event.id === receipt.text);
  };
  const close = async (): Promise<void> => {
    await sessions.shutdownAll("test finished");
    waiters = [];
    rmSync(dir, { recursive: true, force: true });
  };
  return { dir, env, sessions, registry, log, context, call, run, seen, close };
}

export { SESSION_ID, openTestSession };
export type { TestSession };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
