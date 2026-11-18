// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Porty modułów, z których korzysta ocena narzędzi; hook łączy je z prawdziwymi modułami przy składaniu.

import type { EnvSource } from "../../../config/index.ts";
import type { PyDict } from "./python-value.ts";
import type { ProtectionDeps } from "./event-tool-protection.ts";

type Verdict = readonly [decision: string, reason: string] | null;

interface CommandPort {
  canon(text: string): string;
  recognizes(text: string): boolean;
  containsToken(text: string): boolean;
  forSubagents(text: string): string;
}

interface GuardsPort {
  secrets: { evaluate(command: string, cwd: string): Verdict; secretPath(path: string, cwd: string): boolean; codeReadsSecret(code: string, cwd: string): string | null };
  disk: { evaluate(command: string, cwd: string): Verdict; evaluateFileWrite(path: string, cwd: string): Verdict };
}

interface ToolPorts {
  readonly commands: CommandPort;
  readonly guards: GuardsPort;
  questionAllowed(state: PyDict, tool: string): boolean;
  limitRefusal(state: PyDict, tool: string, input: PyDict, shell: string | null): string | null;
  scopeDirectories(sessionId: string): string[];
  accountRefusal(event: PyDict): string | null;
  forcedLocks(state: PyDict, event: PyDict): PyDict;
  filesLimit(): number;
  waitCheck(tool: string, input: unknown): Verdict;
  namingCheck(tool: string, input: unknown): Verdict;
  unlockedPassword(event: PyDict): boolean;
}

/** Katalog stanu trybów jest podawany osobno, bo ochrona stanu rozpoznaje go w treści narzędzi. */
interface ToolDeps extends ProtectionDeps {
  readonly env: EnvSource;
  readonly ports: ToolPorts;
  readonly stateDirectory: string;
}

export type { Verdict, CommandPort, GuardsPort, ToolPorts, ToolDeps };
