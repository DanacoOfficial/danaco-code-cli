// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł operacji wspólnych pul. Odpowiada za obsługę info, status, start, stop, exec, get, upload
// oraz operacji emulatora android: install, run, ui, logcat; każda buduje polecenie klienta.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { boolArg, intArg, invalid, pathArg, serverPath, textArg } from "./arguments.ts";
import { catalogDir, VMS_FILE } from "./catalog-dir.ts";
import { clipResult, outcome, profileArgs, runVm } from "./client.ts";
import { ANDROID_PROFILES, CLIENT_FLAGS, CLIENT_OPERATIONS, COMMON_SKILL, EXEC_VERBS, POOL_SKILLS } from "./names.ts";
import { emitPreview } from "./preview.ts";
import type { Call, Outcome } from "./types.ts";

// --- Opis maszyny i skill ---
/** Pola maszyny z vms.json wypisywane w opisie puli, gdy mają wartość. */
const INFO_FIELDS: readonly string[] = ["description", "limits", "role_limits", "permissions"];

/** Jedna maszyna z vms.json jako wiersze opisu. */
function machineLines(name: string, machine: Record<string, unknown>): string[] {
  const lines = ["Pool " + name + ": " + String(machine["system"] ?? "") + ", slots: " + String(machine["slots"] ?? "?") + ", skill: " + String(machine["skill"])];
  for (const key of INFO_FIELDS) {
    const value = machine[key];
    if (value !== undefined && value !== null && value !== "" && value !== false) lines.push("  " + key + ": " + (typeof value === "string" ? value : JSON.stringify(value)));
  }
  const profiles = machine["profiles"];
  if (Array.isArray(profiles) && profiles.length > 0) lines.push("  profiles: " + profiles.map(String).join(", "));
  return lines;
}

/**
 * Opis puli z vms.json (pule grupy albo sama pula), ścieżka skilla maszyny i — przy `include_skill`
 * — treść SKILL.md. Brak wykazu albo skilla jest zgłaszany w tekście, nie wyjątkiem.
 */
async function toolInfo(call: Call): Promise<Outcome> {
  const include = boolArg(call.input, "include_skill", true);
  const root = catalogDir(call.runtime);
  const skill = POOL_SKILLS[call.pool];
  const lines: string[] = [];
  try {
    const data = JSON.parse(readFileSync(join(root, VMS_FILE), "utf8")) as Record<string, unknown>;
    const groups = (data["groups"] ?? {}) as Record<string, string[]>;
    const machines = (data["vms"] ?? {}) as Record<string, Record<string, unknown>>;
    for (const name of groups[call.pool] ?? [call.pool]) {
      const machine = machines[name];
      if (machine !== undefined) lines.push(...machineLines(name, machine));
    }
  } catch (error) {
    lines.push("machine listing (vms.json) unavailable: " + (error instanceof Error ? error.message : String(error)));
  }
  const skillFile = join(root, "skills", skill, "SKILL.md");
  lines.push("Machine skill: " + skillFile + "; shared rules: skill " + COMMON_SKILL + ".");
  if (include) {
    try {
      lines.push("", "--- SKILL ---", readFileSync(skillFile, "utf8"));
    } catch (error) {
      lines.push("skill unreadable: " + (error instanceof Error ? error.message : String(error)));
    }
  }
  return { text: clipResult(lines.join("\n"), call, "info"), failed: false, exitCode: 0 };
}

// --- Cykl życia sesji ---
/** Argumenty `--profil` tylko dla puli design-studio. */
function studioProfile(call: Call): string[] {
  return call.pool === "design-studio" ? profileArgs(call.input, call.runtime) : [];
}

/** Stan strefy maszyn (`stan`) bez uruchamiania maszyny. */
async function toolStatus(call: Call): Promise<Outcome> {
  return outcome(call, await runVm(call, [CLIENT_OPERATIONS.status, ...studioProfile(call)], call.runtime.settings.STATUS_TIMEOUT_S), "status");
}

/**
 * Start sesji z czystego wzorca: `--czekaj`, profil android (phone|tablet) albo profil i projekt
 * studia (oba wymagane). Przed wywołaniem klienta emituje stan `running`.
 */
async function toolStart(call: Call): Promise<Outcome> {
  const { settings } = call.runtime;
  const waitS = intArg(call.input, "wait_s", null, 0, settings.WAIT_MAX_S);
  const operation: string[] = [CLIENT_OPERATIONS.start];
  if (waitS !== null) operation.push(CLIENT_FLAGS.wait, String(waitS));
  if (call.pool === "android") {
    const profile = textArg(call.input, "profile", settings.ANDROID_PROFILE_MAX_CHARS);
    if (profile !== "") {
      const value = ANDROID_PROFILES[profile];
      if (value === undefined) throw invalid("field profile for android accepts only: " + Object.keys(ANDROID_PROFILES).join(", "));
      operation.push(CLIENT_FLAGS.profile, value);
    }
  } else if (call.pool === "design-studio") {
    if (textArg(call.input, "profile", settings.TEXT_MAX_CHARS) === "" || textArg(call.input, "project", settings.TEXT_MAX_CHARS) === "") {
      throw invalid("design-studio start requires fields profile and project");
    }
    operation.push(...profileArgs(call.input, call.runtime), CLIENT_FLAGS.project, pathArg(textArg(call.input, "project", settings.TEXT_MAX_CHARS), "project"));
  }
  emitPreview(call, "running", "starting session, waiting for a slot");
  return outcome(call, await runVm(call, operation, (waitS ?? 0) + settings.START_TIMEOUT_S), "start");
}

/** Koniec sesji: maszyna i jej dane znikają. */
async function toolStop(call: Call): Promise<Outcome> {
  return outcome(call, await runVm(call, [CLIENT_OPERATIONS.stop, ...studioProfile(call)], call.runtime.settings.STOP_TIMEOUT_S), "stop");
}

/**
 * Polecenie w maszynie: czasownik puli, `--czas`, `--pulpit` (windows) i profil studia; czas
 * klienta to `timeout_s` (albo domyślny) z marginesem.
 */
async function toolExec(call: Call): Promise<Outcome> {
  const { settings } = call.runtime;
  const command = textArg(call.input, "command", settings.COMMAND_MAX_CHARS, true);
  const seconds = intArg(call.input, "timeout_s", null, 1, settings.EXEC_TIMEOUT_MAX_S);
  const operation = [EXEC_VERBS[call.pool], command];
  if (seconds !== null) operation.push(CLIENT_FLAGS.time, String(seconds));
  if (call.pool === "windows" && boolArg(call.input, "desktop", false)) operation.push(CLIENT_FLAGS.desktop);
  operation.push(...studioProfile(call));
  return outcome(call, await runVm(call, operation, (seconds ?? settings.EXEC_TIMEOUT_DEFAULT_S) + settings.CLIENT_MARGIN_S), "exec");
}

// --- Przesyłanie plików ---
/** Pobranie plików z katalogu pracy maszyny do katalogu serwera (`pobierz … --do`). */
async function toolGet(call: Call): Promise<Outcome> {
  const { settings } = call.runtime;
  const paths = call.input["paths"];
  if (!Array.isArray(paths) || paths.length === 0 || paths.length > settings.PATHS_MAX) throw invalid("field paths must be a list of 1 to " + settings.PATHS_MAX + " paths");
  const target = serverPath(textArg(call.input, "target_dir", settings.TEXT_MAX_CHARS, true), "target_dir", "write", call.runtime.env, call.ctx.cwd);
  const operation = [CLIENT_OPERATIONS.download, ...paths.map((path) => pathArg(path, "paths")), CLIENT_FLAGS.target, target, ...studioProfile(call)];
  return outcome(call, await runVm(call, operation, settings.TRANSFER_TIMEOUT_S), "get");
}

/** Wysłanie katalogu serwera do katalogu pracy maszyny (`przeslij`, opcjonalnie `--zastap`). */
async function toolUpload(call: Call): Promise<Outcome> {
  const { settings } = call.runtime;
  const source = serverPath(textArg(call.input, "source_dir", settings.TEXT_MAX_CHARS, true), "source_dir", "read", call.runtime.env, call.ctx.cwd);
  const operation = [CLIENT_OPERATIONS.upload, source];
  if (boolArg(call.input, "replace", false)) operation.push(CLIENT_FLAGS.replace);
  operation.push(...studioProfile(call));
  return outcome(call, await runVm(call, operation, settings.TRANSFER_TIMEOUT_S), "upload");
}

// --- Emulator android ---
/** Instalacja pliku APK albo AAB z katalogu wysłanego do maszyny. */
async function toolInstall(call: Call): Promise<Outcome> {
  const { settings } = call.runtime;
  const file = pathArg(textArg(call.input, "file", settings.TEXT_MAX_CHARS, true), "file");
  return outcome(call, await runVm(call, [CLIENT_OPERATIONS.install, file], settings.INSTALL_TIMEOUT_S), "install");
}

/** Uruchomienie aplikacji po nazwie pakietu i opcjonalnej aktywności. */
async function toolRun(call: Call): Promise<Outcome> {
  const { settings } = call.runtime;
  const operation = [CLIENT_OPERATIONS.launch, pathArg(textArg(call.input, "package", settings.PACKAGE_MAX_CHARS, true), "package")];
  const activity = textArg(call.input, "activity", settings.PACKAGE_MAX_CHARS);
  if (activity !== "") operation.push(pathArg(activity, "activity"));
  return outcome(call, await runVm(call, operation, settings.RUN_TIMEOUT_S), "run");
}

/** Drzewo interfejsu urządzenia ze współrzędnymi środka elementów. */
async function toolUi(call: Call): Promise<Outcome> {
  return outcome(call, await runVm(call, [CLIENT_OPERATIONS.ui], call.runtime.settings.SHORT_TIMEOUT_S), "ui");
}

/**
 * Dziennik logcat: opcjonalny pakiet, `--linie` i `--filtr`; wynik niesie też wiersze do widoku
 * logu.
 */
async function toolLogcat(call: Call): Promise<Outcome> {
  const { settings } = call.runtime;
  const operation: string[] = [CLIENT_OPERATIONS.logcat];
  const pkg = textArg(call.input, "package", settings.PACKAGE_MAX_CHARS);
  if (pkg !== "") operation.push(pathArg(pkg, "package"));
  const lines = intArg(call.input, "lines", null, 1, settings.LOGCAT_LINES_MAX);
  if (lines !== null) operation.push(CLIENT_FLAGS.lines, String(lines));
  const filter = textArg(call.input, "filter", settings.FILTER_MAX_CHARS);
  if (filter !== "") operation.push(CLIENT_FLAGS.filter, filter);
  const result = outcome(call, await runVm(call, operation, settings.RUN_TIMEOUT_S), "logcat");
  return { ...result, lines: result.text.split("\n") };
}

export { studioProfile, toolInfo, toolStatus, toolStart, toolStop, toolExec, toolGet, toolUpload, toolInstall, toolRun, toolUi, toolLogcat };
