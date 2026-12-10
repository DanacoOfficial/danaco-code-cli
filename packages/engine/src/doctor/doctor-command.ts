// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/doctor/doctor-command.ts
// Responsibility:   Polecenie `danaco-code doctor` diagnozuje instalację Code CLI: wersję i system, adres interfejsu danaco-code, poświadczenie użytkownika, katalogi produktu, komponenty bieżącego systemu oraz konfigurację serwerów MCP. Każda kontrola daje wiersz ze stanem; kod wyjścia 1 oznacza co najmniej jeden błąd.
// Dependencies:     moduły api/endpoint, auth/login-command, auth/user-credential, components (bundled, install, paths, target), programs/config-discovery; pakiet config (platform); node:fs/promises.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { access, constants, stat } from "node:fs/promises";
import type { EnvSource } from "@danaco-code-cli/config/env.ts";
import { resolvePlatformPaths } from "@danaco-code-cli/config/platform.ts";
import { API_URL_MISSING_MESSAGE, findApiBase } from "../api/endpoint.ts";
import { SOURCE_LABELS } from "../auth/login-command.ts";
import { openStore, resolveUserCredential } from "../auth/user-credential.ts";
import type { UserCredentialSource } from "../auth/user-credential.ts";
import type { TokenStore } from "../auth/token-store.ts";
import { bundledComponentManifest } from "../components/bundled.ts";
import { inspectComponents } from "../components/install.ts";
import { componentsDirectory } from "../components/paths.ts";
import { currentComponentTarget } from "../components/target.ts";
import { discoverServers } from "../programs/config-discovery.ts";
import { t } from "@danaco-code-cli/i18n/catalog.ts";

/** Ten typ opisuje stan pojedynczej kontroli diagnozy. */
type CheckState = "ok" | "warning" | "error";

/** Ten opis zawiera wynik pojedynczej kontroli: stan, nazwę kontroli i opis wyniku. */
interface DoctorCheck {
  state: CheckState;
  name: string;
  detail: string;
}

/** Ten opis zawiera zależności polecenia; testy podstawiają środowisko, system, magazyn poświadczeń i kontrolę komponentów. */
interface DoctorDeps {
  env: EnvSource;
  cwd: string;
  version: string;
  out: (line: string) => void;
  platform?: string;
  arch?: string;
  runtime?: string;
  store?: TokenStore;
  /** Funkcja zwraca źródło poświadczenia albo `null`, gdy użytkownik nie jest zalogowany. */
  credentialSource?: () => Promise<UserCredentialSource | null>;
  /** Funkcja zwraca nazwy komponentów z brakującymi albo niezgodnymi plikami. */
  componentIssues?: (target: string) => Promise<string[]>;
}

/** Opis użycia polecenia `danaco-code doctor` w języku komunikatów. */
function doctorUsage(): string {
  return t("doctor.usage");
}

/** Oznaczenia stanów wyrównane do najdłuższego, aby nazwy kontroli zaczynały się w jednej kolumnie. */
function marks(): Readonly<Record<CheckState, string>> {
  const labels = { ok: t("doctor.mark.ok"), warning: t("doctor.mark.warning"), error: t("doctor.mark.error") };
  const width = Math.max(...Object.values(labels).map((label) => label.length));
  return { ok: labels.ok.padEnd(width), warning: labels.warning.padEnd(width), error: labels.error.padEnd(width) };
}

function check(state: CheckState, name: string, detail: string): DoctorCheck {
  return { state, name, detail };
}

function checkSystem(deps: DoctorDeps): DoctorCheck {
  const platform = deps.platform ?? process.platform;
  const arch = deps.arch ?? process.arch;
  const runtime = deps.runtime ?? `Bun ${Bun.version}`;
  const target = currentComponentTarget(platform, arch);
  const detail = `${platform} ${arch}, ${runtime}`;
  const name = t("doctor.name.system");
  return target === undefined ? check("error", name, t("doctor.system_unsupported", { detail })) : check("ok", name, t("doctor.system_target", { detail, target }));
}

function checkApi(env: EnvSource): DoctorCheck {
  const base = findApiBase(env);
  const name = t("doctor.name.api");
  return base === undefined ? check("error", name, API_URL_MISSING_MESSAGE) : check("ok", name, base.url);
}

async function defaultCredentialSource(deps: DoctorDeps): Promise<UserCredentialSource | null> {
  const store = openStore(deps.env, deps.store === undefined ? {} : { store: deps.store });
  const credential = await resolveUserCredential(deps.env, { store });
  return credential === null ? null : credential.source;
}

async function checkCredential(deps: DoctorDeps): Promise<DoctorCheck> {
  try {
    const source = await (deps.credentialSource ?? (() => defaultCredentialSource(deps)))();
    if (source === null) return check("error", t("doctor.name.credential"), t("doctor.credential_missing"));
    return check("ok", t("doctor.name.credential"), SOURCE_LABELS[source]);
  } catch (error) {
    return check("error", t("doctor.name.credential"), t("doctor.credential_unreadable", { message: error instanceof Error ? error.message : String(error) }));
  }
}

async function directoryState(path: string): Promise<"writable" | "missing" | "not-writable" | "not-directory"> {
  try {
    if (!(await stat(path)).isDirectory()) return "not-directory";
  } catch {
    return "missing";
  }
  try {
    await access(path, constants.W_OK);
    return "writable";
  } catch {
    return "not-writable";
  }
}

async function checkDirectories(env: EnvSource): Promise<DoctorCheck[]> {
  const paths = resolvePlatformPaths({ env });
  const entries: Array<[string, string]> = [
    [t("doctor.directory.config"), paths.configHome],
    [t("doctor.directory.data"), paths.dataHome],
    [t("doctor.directory.cache"), paths.cacheHome],
    [t("doctor.directory.state"), paths.stateHome],
  ];
  const results: DoctorCheck[] = [];
  for (const [label, path] of entries) {
    const state = await directoryState(path);
    const name = t("doctor.name.directory", { label });
    if (state === "writable") results.push(check("ok", name, path));
    else if (state === "missing") results.push(check("warning", name, t("doctor.directory_missing", { path })));
    else results.push(check("error", name, t(state === "not-writable" ? "doctor.directory_not_writable" : "doctor.directory_not_directory", { path })));
  }
  return results;
}

async function defaultComponentIssues(env: EnvSource, target: string): Promise<string[]> {
  const issues = await inspectComponents(bundledComponentManifest(), target as Parameters<typeof inspectComponents>[1], componentsDirectory({ env }));
  return [...new Set(issues.map((issue) => issue.item.component.name))];
}

async function checkComponents(deps: DoctorDeps): Promise<DoctorCheck> {
  const target = currentComponentTarget(deps.platform ?? process.platform, deps.arch ?? process.arch);
  const name = t("doctor.name.components");
  if (target === undefined) return check("error", name, t("doctor.components_unsupported"));
  try {
    const missing = await (deps.componentIssues ?? ((value: string) => defaultComponentIssues(deps.env, value)))(target);
    if (missing.length === 0) return check("ok", name, t("doctor.components_complete", { target }));
    return check("error", name, t("doctor.components_missing", { names: missing.join(", ") }));
  } catch (error) {
    return check("error", name, t("doctor.components_failed", { message: error instanceof Error ? error.message : String(error) }));
  }
}

function checkMcp(env: EnvSource, cwd: string): DoctorCheck {
  const discovery = discoverServers({ cwd, env });
  const count = discovery.servers.size;
  if (discovery.errors.length > 0) {
    const problems = discovery.errors.map((issue) => `${issue.name} (${issue.scope}): ${issue.message}`).join("; ");
    return check("error", t("doctor.name.mcp"), t("doctor.mcp_errors", { configured: String(count), problems }));
  }
  return check("ok", t("doctor.name.mcp"), count === 0 ? t("doctor.mcp_none") : t("doctor.mcp_configured", { configured: String(count) }));
}

/**
 * Wykonuje wszystkie kontrole diagnozy w ustalonej kolejności.
 *
 * @param deps Zależności polecenia.
 * @returns Wyniki kontroli w kolejności wypisywania.
 */
async function runDoctorChecks(deps: DoctorDeps): Promise<DoctorCheck[]> {
  return [
    check("ok", "Danaco Code", deps.version),
    checkSystem(deps),
    checkApi(deps.env),
    await checkCredential(deps),
    ...(await checkDirectories(deps.env)),
    await checkComponents(deps),
    checkMcp(deps.env, deps.cwd),
  ];
}

/**
 * Obsługuje polecenie `danaco-code doctor`: wypisuje wynik każdej kontroli i podsumowanie.
 *
 * @param args Argumenty po nazwie polecenia; dopuszczalne są wyłącznie `--help` i `-h`.
 * @param deps Zależności polecenia.
 * @returns Kod wyjścia: 0 bez błędów, 1 przy co najmniej jednym błędzie, 2 przy błędnym użyciu.
 */
async function runDoctor(args: readonly string[], deps: DoctorDeps): Promise<number> {
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
    deps.out(doctorUsage());
    return 0;
  }
  if (args.length > 0) {
    deps.out(doctorUsage());
    return 2;
  }
  const checks = await runDoctorChecks(deps);
  const marked = marks();
  for (const item of checks) deps.out(`${marked[item.state]} ${item.name}: ${item.detail}`);
  const errors = checks.filter((item) => item.state === "error").length;
  const warnings = checks.filter((item) => item.state === "warning").length;
  deps.out("");
  deps.out(errors === 0 ? t("doctor.result_ok", { warnings: String(warnings) }) : t("doctor.result_errors", { errors: String(errors), warnings: String(warnings) }));
  return errors === 0 ? 0 : 1;
}

export { doctorUsage, runDoctor, runDoctorChecks };
export type { CheckState, DoctorCheck, DoctorDeps };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
