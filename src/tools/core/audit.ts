// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Dziennik bezpieczeństwa: dopisuje zdarzenia decyzji polityki ścieżek, maskowania i ustawień do
// pliku JSONL bez treści plików i jawnych ścieżek. Zapis nigdy nie zgłasza wyjątku.

import { closeSync, constants, mkdirSync, openSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { tempDir } from "./environment.ts";
import type { CoreRuntime } from "./environment.ts";
import { coreSettings } from "./settings.ts";

/**
 * Plik dziennika: `DANACO_TOOLS_CORE_AUDIT_FILE`, a bez niej
 * `<tempDir>/danaco-tools/audit.jsonl`.
 */
function auditFile(runtime: CoreRuntime): string {
  const { env } = runtime;
  const explicit = coreSettings(env).AUDIT_FILE;
  return explicit || join(tempDir(env), "danaco-tools", "audit.jsonl");
}

/** Czas zegara w postaci `YYYY-MM-DDTHH:MM:SSZ`. */
function stamp(now: number): string {
  return new Date(now).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/**
 * Dopisuje zdarzenie do dziennika (katalog 0700, plik 0600, `O_APPEND`) z czasem i sesją; każdy
 * błąd zapisu albo serializacji jest pomijany, bo dziennik nie może zmienić przebiegu narzędzia.
 */
function audit(event: Record<string, unknown>, runtime: CoreRuntime): void {
  try {
    const record = { ts: stamp(runtime.clock.now()), session: runtime.sessionId, ...event };
    const line = JSON.stringify(record) + "\n";
    const path = auditFile(runtime);
    mkdirSync(dirname(path), { mode: 0o700, recursive: true });
    const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND, 0o600);
    try {
      writeSync(fd, line);
    } finally {
      closeSync(fd);
    }
  } catch {
    return;
  }
}

export { auditFile, audit };
