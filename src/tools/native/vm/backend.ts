// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { cleanOutput, ToolError } from "../core/index.ts";
import type { ToolContext } from "../core/index.ts";
import { createCloudBackend } from "./cloud/backend.ts";
import { createLocalBackend } from "./local/backend.ts";
import type { Pool } from "./names.ts";
import type { VmRequest } from "./requests.ts";
import type { VmSettings } from "./settings.ts";

const FORMS = ["local", "cloud"] as const;
type VmForm = (typeof FORMS)[number];

const BACKENDS_SERVICE = "vm_backends";

interface FormCapability {
  form: VmForm;
  environment: Pool;
  available: boolean;
  reasons: string[];
  details: Record<string, string>;
}

/** `stdout`: dokument JSON pola `wynik` ramki `koniec` albo wyjście polecenia; `stderr`: ostrzeżenia i błędy. */
interface VmResult {
  code: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  durationMs: number;
}

interface BackendCall {
  request: VmRequest;
  context: ToolContext;
  settings: VmSettings;
  progress(text: string): void;
  output?(line: string): void;
}

interface VmBackend {
  readonly form: VmForm;
  capability(environment: Pool, context: ToolContext, settings: VmSettings): Promise<FormCapability>;
  execute(call: BackendCall): Promise<VmResult>;
}

type VmBackends = Readonly<Record<VmForm, VmBackend>>;

function isForm(value: unknown): value is VmForm {
  return typeof value === "string" && (FORMS as readonly string[]).includes(value);
}

function otherForm(form: VmForm): VmForm {
  return form === "local" ? "cloud" : "local";
}

function createBackends(): VmBackends {
  return { local: createLocalBackend(), cloud: createCloudBackend() };
}

/** Backendy z kontekstu (podłączone przez integratora albo test), a bez nich backendy wbudowane. */
function resolveBackends(context: ToolContext): VmBackends {
  try {
    return context.service<VmBackends>(BACKENDS_SERVICE);
  } catch (error) {
    if (error instanceof ToolError && error.code === "service_missing") return createBackends();
    throw error;
  }
}

function mergedOutput(result: VmResult): string {
  const parts = [result.stdout, result.stderr].map((part) => cleanOutput(part).trim()).filter((part) => part !== "");
  return parts.join("\n");
}

export { FORMS, BACKENDS_SERVICE, isForm, otherForm, createBackends, resolveBackends, mergedOutput };
export type { VmForm, FormCapability, VmResult, BackendCall, VmBackend, VmBackends };
