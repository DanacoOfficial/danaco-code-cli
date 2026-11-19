// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ToolContext } from "../core/index.ts";
import { openCatalog } from "./catalog.ts";
import type { Catalog } from "./catalog.ts";
import { readProgramsSettings } from "./settings.ts";
import type { ProgramsSettings } from "./settings.ts";

const SSH = ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "-o", "ServerAliveInterval=30"];
const SYNC_TIMEOUT_MS = 300_000;
const SYNC_MARK = ".synced";

interface CatalogAccess {
  settings: ProgramsSettings;
  catalog: Catalog;
  /** Ostrzeżenie o nieudanym odświeżeniu kopii katalogu w trybie zdalnym; puste, gdy kopia jest aktualna. */
  warning: string;
}

interface SyncFailure {
  at: number;
  warning: string;
}

const FAILURES = new Map<string, SyncFailure>();

function syncDue(settings: ProgramsSettings, now: number): boolean {
  const failure = FAILURES.get(settings.catalog);
  if (failure !== undefined && now - failure.at < settings.syncRetryMs) return false;
  try {
    return now - Math.floor(statSync(join(settings.catalog, SYNC_MARK)).mtimeMs) >= settings.syncIntervalMs;
  } catch {
    return true;
  }
}

/** Tryb zdalny: odświeża kopię katalogu w obszarze sesji; wywołanie trwa w tle, więc nie wstrzymuje agenta. */
async function syncCatalog(context: ToolContext, settings: ProgramsSettings): Promise<string> {
  if (!settings.remote) return "";
  if (!syncDue(settings, context.clock.now())) return FAILURES.get(settings.catalog)?.warning ?? "";
  const includes = ["/registry/***", "/vms.json", "/categories.json", "/aliases.json", "/skills/", "/skills/*/", "/skills/*/SKILL.md", "/skills/*/references/***"];
  mkdirSync(settings.catalog, { recursive: true });
  context.emit("odświeżanie katalogu z " + settings.nexus);
  const outcome = await context.spawn({
    argv: ["rsync", "-a", "--delete", "-e", SSH.join(" "), ...includes.map((item) => "--include=" + item), "--exclude=*", settings.nexus + ":" + settings.nexusCatalog + "/", settings.catalog + "/"],
    timeoutMs: SYNC_TIMEOUT_MS,
  });
  if (outcome.exitCode !== 0) {
    const reason = outcome.stderr.trim().slice(-300) || "kod wyjścia " + String(outcome.exitCode);
    const warning = "(uwaga: nie udało się odświeżyć katalogu z " + settings.nexus + ": " + reason + ")";
    FAILURES.set(settings.catalog, { at: context.clock.now(), warning });
    return warning;
  }
  FAILURES.delete(settings.catalog);
  writeFileSync(join(settings.catalog, SYNC_MARK), "");
  return "";
}

/** Ustawienia, aktualny indeks katalogu i ostrzeżenie synchronizacji dla jednego wywołania narzędzia. */
async function openAccess(context: ToolContext): Promise<CatalogAccess> {
  const settings = readProgramsSettings(context.env, context.session.area("programs"));
  const warning = await syncCatalog(context, settings);
  return { settings, catalog: openCatalog(settings), warning };
}

function withWarning(access: CatalogAccess, text: string): string {
  return access.warning === "" ? text : access.warning + "\n" + text;
}

export { SSH, openAccess, withWarning };
export type { CatalogAccess };
