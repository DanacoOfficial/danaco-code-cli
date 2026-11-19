// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { cleanOutput, ToolError } from "../core/index.ts";
import type { ToolContext } from "../core/index.ts";
import { CLIENT_FLAGS } from "./names.ts";
import type { VmSettings } from "./settings.ts";

/** Nazwa interfejsu klienta maszyn w `context.service`; brak interfejsu oznacza klienta procesowego. */
const CLIENT_SERVICE = "vm_client";
const MISSING_CLIENT_CODE = 127;
const TIMEOUT_CODE = 124;
const PROGRESS_MARK = "… ";

interface ClientRequest {
  /** Pula maszyn; pusty napis oznacza operację bez puli (wykaz pul). */
  pool: string;
  vmSession: string;
  operation: string[];
  timeoutS: number;
  onProgress?: (text: string) => void;
  onOutput?: (line: string) => void;
}

interface ClientResult {
  code: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  durationMs: number;
}

/** Wąski interfejs klienta maszyn; w testach zastępowany zaślepką. */
interface VmClient {
  run(context: ToolContext, request: ClientRequest): Promise<ClientResult>;
}

/** Wiersz poleceń klienta: `danaco-vm [--zadanie ID] [pula] <operacja> …`. */
function clientArgv(program: string, request: ClientRequest): string[] {
  const prefix = request.vmSession === "" ? [] : [CLIENT_FLAGS.session, request.vmSession];
  return [program, ...prefix, ...(request.pool === "" ? [] : [request.pool]), ...request.operation];
}

function withoutProgress(stderr: string): string {
  return stderr
    .split("\n")
    .filter((line) => !line.startsWith(PROGRESS_MARK))
    .join("\n");
}

/** Klient procesowy: uruchamia polecenie klienta przez `context.spawn`, wiersze postępu przekazuje do `onProgress`. */
function spawnClient(settings: VmSettings): VmClient {
  return {
    async run(context, request) {
      const program = Bun.which(settings.client, { PATH: context.env["PATH"] ?? "" });
      if (program === null) return { code: MISSING_CLIENT_CODE, stdout: "", stderr: "Brak polecenia " + settings.client + " w PATH.", timedOut: false, durationMs: 0 };
      const outcome = await context.spawn({
        argv: clientArgv(program, request),
        timeoutMs: request.timeoutS * 1000,
        captureChars: settings.numbers.CAPTURE_CHARS,
        onLine: (stream, line) => {
          if (stream === "stdout") request.onOutput?.(line);
          else if (line.startsWith(PROGRESS_MARK)) request.onProgress?.(line.slice(PROGRESS_MARK.length));
        },
      });
      const code = outcome.timedOut ? TIMEOUT_CODE : (outcome.exitCode ?? 1);
      return { code, stdout: outcome.stdout, stderr: withoutProgress(outcome.stderr), timedOut: outcome.timedOut, durationMs: outcome.durationMs };
    },
  };
}

/** Klient z kontekstu (podłączony przez integratora albo zaślepka testu), a bez niego klient procesowy. */
function resolveClient(context: ToolContext, settings: VmSettings): VmClient {
  try {
    return context.service<VmClient>(CLIENT_SERVICE);
  } catch (error) {
    if (error instanceof ToolError && error.code === "service_missing") return spawnClient(settings);
    throw error;
  }
}

function mergedOutput(result: ClientResult): string {
  const parts = [result.stdout, result.stderr].map((part) => cleanOutput(part).trim()).filter((part) => part !== "");
  return parts.join("\n");
}

export { CLIENT_SERVICE, MISSING_CLIENT_CODE, TIMEOUT_CODE, clientArgv, spawnClient, resolveClient, mergedOutput };
export type { ClientRequest, ClientResult, VmClient };
