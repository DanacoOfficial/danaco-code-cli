// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Programowa orkiestracja kontekstów (odpowiednik team.async.d.ts): spawnContext, releaseContext i
// listContexts nad portem AgentLauncher, z uchwytem status/tail/result/log dla kodu orkiestracji.

import type { AgentCompletion, AgentLauncher, AgentToolInput, ContextApi, ContextHandle } from "./shared-types.ts";
import type { AgentId, AgentSpec } from "./types.ts";

type ContextStatus = ContextHandle["status"];

/** Odczyt stanu kontekstu, którego AgentLauncher sam nie udostępnia; wstrzykiwany. */
interface ContextReader {
  status(agentId: AgentId): ContextStatus;
  tail(agentId: AgentId, lines: number): Promise<string>;
  result(agentId: AgentId): Promise<AgentCompletion>;
  deliver(agentId: AgentId, text: string): Promise<void>;
  release(agentId: AgentId): Promise<void>;
}

interface ContextEntry {
  name: string;
  agentId: AgentId;
  number: number;
  released: boolean;
}

function specFromRole(role: string, prompt: string, fork: boolean): AgentSpec {
  return { role, modelCode: "inherit", launchMode: fork ? "fork" : "nested", isolation: "inherit", source: "built-in", prompt };
}

function inputFor(prompt: string, fork: boolean): AgentToolInput {
  return { prompt, runMode: "background", fork, isolation: "stdio" };
}

/** Buduje tabelę kontekstów nad launcherem i czytnikiem stanu. */
function createContextApi(launcher: AgentLauncher, reader: ContextReader, options: { defaultRole?: string } = {}): ContextApi {
  const entries = new Map<string, ContextEntry>();
  const defaultRole = options.defaultRole ?? "executor";

  function handleOf(entry: ContextEntry): ContextHandle {
    return {
      name: entry.name,
      status: entry.released ? "released" : reader.status(entry.agentId),
      tail: (lines: number) => reader.tail(entry.agentId, lines),
      result: () => reader.result(entry.agentId),
      log: (text: string) => reader.deliver(entry.agentId, text),
    };
  }

  return {
    async spawnContext(spawn): Promise<ContextHandle> {
      if (entries.has(spawn.name)) throw new Error("context " + spawn.name + " already exists");
      const fork = spawn.fork === true;
      const spec = specFromRole(spawn.role || defaultRole, spawn.initialPrompt, fork);
      const launched = await launcher.launchBackground(spec, inputFor(spawn.initialPrompt, fork));
      const entry: ContextEntry = { name: spawn.name, agentId: launched.agentId, number: launched.number, released: false };
      entries.set(spawn.name, entry);
      return handleOf(entry);
    },
    async releaseContext(name): Promise<void> {
      const entry = entries.get(name);
      if (entry === undefined) throw new Error("no context named " + name);
      if (!entry.released) {
        await reader.release(entry.agentId);
        entry.released = true;
      }
    },
    async listContexts(): Promise<ContextHandle[]> {
      return [...entries.values()].map((entry) => handleOf(entry));
    },
  };
}

export { createContextApi, specFromRole, inputFor };
export type { ContextReader, ContextEntry, ContextStatus };
