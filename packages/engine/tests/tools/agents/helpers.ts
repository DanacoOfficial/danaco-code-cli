// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/agents/helpers.ts
// Responsibility:   Moduł pomocniczy testów agentów: katalog tymczasowy stanu, jawne środowisko kontekstu narzędzia oraz zastępcze Code CLI w trybie stream-json.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveConfig } from "@danaco-code-cli/config/index.ts";
import { systemClock } from "@danaco-code-cli/shared/index.ts";
import type { PermissionDecision, ToolContext } from "@danaco-code-cli/engine/tools/tool.ts";
import type { ViewModel } from "@danaco-code-cli/engine/view/index.ts";
import { AgentStore, readAgentsSettings } from "@danaco-code-cli/engine/tools/agents/index.ts";
import type { AgentsSettings } from "@danaco-code-cli/engine/tools/agents/index.ts";

/** Zastępcze Code CLI: po każdej wiadomości drukuje init, krok asystenta i wynik tury. */
const FAKE_CLI_SOURCE = `
const mode = process.argv.find((item) => item.startsWith("--mode="))?.slice("--mode=".length) ?? "echo";
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const emit = (event) => { process.stdout.write(JSON.stringify(event) + "\\n"); };
emit({ type: "system", subtype: "init", session_id: "cli-" + String(process.pid) });
const decoder = new TextDecoder();
let buffer = "";
for await (const chunk of Bun.stdin.stream()) {
  buffer += decoder.decode(chunk, { stream: true });
  let index = buffer.indexOf("\\n");
  while (index >= 0) {
    const line = buffer.slice(0, index);
    buffer = buffer.slice(index + 1);
    index = buffer.indexOf("\\n");
    if (line.trim().length === 0) continue;
    const text = JSON.parse(line).message.content[0].text;
    emit({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "working on: " + text }] } });
    if (mode === "slow") await pause(20000);
    if (mode === "crash") process.exit(3);
    const long = mode === "long" ? Array.from({ length: 60 }, (_, i) => "line " + String(i + 1) + " " + "x".repeat(100)).join("\\n") : "";
    emit({ type: "result", subtype: mode === "error" ? "error" : "success", is_error: mode === "error", result: mode === "long" ? long : "Result: " + text, total_cost_usd: 0.01 });
  }
}
process.exit(0);
`;

/** Środowisko testowe: katalog stanu, ścieżka zastępczego CLI i jawne zmienne kontekstu. */
interface AgentsTestEnv {
  root: string;
  cli: string;
  env: Record<string, string>;
  settings: AgentsSettings;
  cleanup(): void;
}

/** To zmienne bieżącego testu przekazywane narzędziom przez `context.env`. */
let activeEnv: Record<string, string> = {};

/** Tworzy katalog tymczasowy ze zastępczym CLI i jawne środowisko. */
function makeTestEnv(mode = "echo"): AgentsTestEnv {
  const root = mkdtempSync(join(tmpdir(), "danaco-agents-test-"));
  const cli = join(root, "fake-cli.ts");
  writeFileSync(cli, "#!" + process.execPath + "\n" + FAKE_CLI_SOURCE, { mode: 0o700 });
  chmodSync(cli, 0o700);
  const env: Record<string, string> = {
    PATH: "/usr/local/bin:/usr/bin:/bin",
    HOME: join(root, "home"),
    TMPDIR: root,
    USER: "tester",
    DANACO_CODE_CLI_TOOLS_AGENTS_BASE_DIR_TEMPLATE: join(root, "state", "{user}"),
    DANACO_CODE_CLI_TOOLS_AGENTS_CLI_COMMAND: cli,
    DANACO_CODE_CLI_TOOLS_AGENTS_CLI_ARGS: "--mode=" + mode,
    DANACO_CODE_CLI_TOOLS_AGENTS_IDLE_CLOSE_S: "0.2",
    DANACO_CODE_CLI_TOOLS_AGENTS_IDLE_POLL_MS: "40",
    DANACO_CODE_CLI_TOOLS_AGENTS_MAILBOX_RECHECK_MS: "60",
    DANACO_CODE_CLI_TOOLS_AGENTS_START_WAIT_S: "2",
    DANACO_CODE_CLI_TOOLS_AGENTS_START_POLL_MS: "40",
    DANACO_CODE_CLI_TOOLS_AGENTS_RESULT_POLL_MS: "60",
    DANACO_CODE_CLI_TOOLS_AGENTS_LIST_POLL_MS: "60",
    DANACO_CODE_CLI_TOOLS_AGENTS_STOP_WAIT_S: "1.5",
    DANACO_CODE_CLI_TOOLS_AGENTS_STOP_POLL_MS: "40",
    DANACO_CODE_CLI_TOOLS_AGENTS_STOP_GRACE_S: "1.6",
    DANACO_CODE_CLI_TOOLS_AGENTS_REMOTE_RESUME_DELAY_S: "0.02",
  };
  activeEnv = env;
  return { root, cli, env, settings: readAgentsSettings(env), cleanup: () => { activeEnv = {}; rmSync(root, { recursive: true, force: true }); } };
}

/** Dopisuje zmienne do środowiska bieżącego testu. */
function applyEnv(env: Record<string, string>): void {
  Object.assign(activeEnv, env);
}

/** Usuwa zmienną ze środowiska bieżącego testu. */
function removeEnv(name: string): void {
  delete activeEnv[name];
}

/** To ustawienia podsystemu odczytane ze środowiska bieżącego testu. */
function currentSettings(): AgentsSettings {
  return readAgentsSettings(activeEnv);
}

/** To magazyn agentów sesji ze środowiska bieżącego testu. */
function sessionStore(session: string): AgentStore {
  return new AgentStore(currentSettings(), session, activeEnv["USER"] ?? "tester");
}

/** To kontekst wywołania ze środowiskiem testu i zegarem systemowym. */
function makeContext(session: string, options: { decision?: PermissionDecision; emitted?: ViewModel[]; signal?: AbortSignal; cwd?: string } = {}): ToolContext {
  return {
    config: resolveConfig({}),
    env: activeEnv,
    clock: systemClock,
    signal: options.signal ?? new AbortController().signal,
    cwd: options.cwd ?? tmpdir(),
    session: { dir: "/tmp", id: session },
    emit: (view) => { options.emitted?.push(view); },
    permission: async () => options.decision ?? { behavior: "allow" },
  };
}

/** Czeka na warunek odpytując co 50 ms, najwyżej `timeoutMs`. */
async function waitUntil(condition: () => boolean, timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
  if (!condition()) throw new Error("condition not met within " + String(timeoutMs) + " ms");
}

/** To czytelny opis zadania spełniający minimum 20 znaków. */
const TASK = "Please inspect the repository tests and write a short report without changing any files.";

export { TASK, applyEnv, currentSettings, makeContext, makeTestEnv, removeEnv, sessionStore, waitUntil };
export type { AgentsTestEnv };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
