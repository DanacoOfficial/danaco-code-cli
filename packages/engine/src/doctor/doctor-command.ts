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

/** Ten typ opisuje stan pojedynczej kontroli diagnozy. */
type CheckState = "ok" | "uwaga" | "błąd";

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

/** Opis użycia polecenia `danaco-code doctor`. */
const DOCTOR_USAGE = "Użycie: danaco-code doctor   diagnoza instalacji: wersja, system, adres interfejsu, poświadczenie, katalogi, komponenty, serwery MCP";

const MARKS: Readonly<Record<CheckState, string>> = { ok: "[ok]   ", uwaga: "[uwaga]", błąd: "[błąd] " };

function check(state: CheckState, name: string, detail: string): DoctorCheck {
  return { state, name, detail };
}

function checkSystem(deps: DoctorDeps): DoctorCheck {
  const platform = deps.platform ?? process.platform;
  const arch = deps.arch ?? process.arch;
  const runtime = deps.runtime ?? `Bun ${Bun.version}`;
  const target = currentComponentTarget(platform, arch);
  const detail = `${platform} ${arch}, ${runtime}`;
  return target === undefined ? check("błąd", "System", `${detail}; system nie ma zestawu komponentów Code CLI`) : check("ok", "System", `${detail}; cel komponentów ${target}`);
}

function checkApi(env: EnvSource): DoctorCheck {
  const base = findApiBase(env);
  return base === undefined ? check("błąd", "Adres interfejsu danaco-code", API_URL_MISSING_MESSAGE) : check("ok", "Adres interfejsu danaco-code", base.url);
}

async function defaultCredentialSource(deps: DoctorDeps): Promise<UserCredentialSource | null> {
  const store = openStore(deps.env, deps.store === undefined ? {} : { store: deps.store });
  const credential = await resolveUserCredential(deps.env, { store });
  return credential === null ? null : credential.source;
}

async function checkCredential(deps: DoctorDeps): Promise<DoctorCheck> {
  try {
    const source = await (deps.credentialSource ?? (() => defaultCredentialSource(deps)))();
    if (source === null) return check("błąd", "Poświadczenie", "nie zalogowano; użyj `danaco-code login` albo `danaco-code access-key set`");
    return check("ok", "Poświadczenie", SOURCE_LABELS[source]);
  } catch (error) {
    return check("błąd", "Poświadczenie", `nie udało się odczytać magazynu poświadczeń: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function directoryState(path: string): Promise<"zapisywalny" | "brak" | "bez prawa zapisu" | "nie jest katalogiem"> {
  try {
    if (!(await stat(path)).isDirectory()) return "nie jest katalogiem";
  } catch {
    return "brak";
  }
  try {
    await access(path, constants.W_OK);
    return "zapisywalny";
  } catch {
    return "bez prawa zapisu";
  }
}

async function checkDirectories(env: EnvSource): Promise<DoctorCheck[]> {
  const paths = resolvePlatformPaths({ env });
  const entries: Array<[string, string]> = [["konfiguracja", paths.configHome], ["dane", paths.dataHome], ["pamięć podręczna", paths.cacheHome], ["stan", paths.stateHome]];
  const results: DoctorCheck[] = [];
  for (const [label, path] of entries) {
    const state = await directoryState(path);
    const name = `Katalog: ${label}`;
    if (state === "zapisywalny") results.push(check("ok", name, path));
    else if (state === "brak") results.push(check("uwaga", name, `${path} nie istnieje; Code CLI zakłada go przy pierwszym starcie sesji`));
    else results.push(check("błąd", name, `${path}: ${state}`));
  }
  return results;
}

async function defaultComponentIssues(env: EnvSource, target: string): Promise<string[]> {
  const issues = await inspectComponents(bundledComponentManifest(), target as Parameters<typeof inspectComponents>[1], componentsDirectory({ env }));
  return [...new Set(issues.map((issue) => issue.item.component.name))];
}

async function checkComponents(deps: DoctorDeps): Promise<DoctorCheck> {
  const target = currentComponentTarget(deps.platform ?? process.platform, deps.arch ?? process.arch);
  if (target === undefined) return check("błąd", "Komponenty", "brak zestawu komponentów dla tego systemu");
  try {
    const missing = await (deps.componentIssues ?? ((value: string) => defaultComponentIssues(deps.env, value)))(target);
    if (missing.length === 0) return check("ok", "Komponenty", `komplet dla ${target}`);
    return check("błąd", "Komponenty", `brakujące albo uszkodzone: ${missing.join(", ")}; Code CLI pobiera je przy starcie sesji z punktu dystrybucji`);
  } catch (error) {
    return check("błąd", "Komponenty", `kontrola nie powiodła się: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function checkMcp(env: EnvSource, cwd: string): DoctorCheck {
  const discovery = discoverServers({ cwd, env });
  const count = discovery.servers.size;
  if (discovery.errors.length > 0) {
    const problems = discovery.errors.map((issue) => `${issue.name} (${issue.scope}): ${issue.message}`).join("; ");
    return check("błąd", "Serwery MCP", `skonfigurowane: ${count}; błędy konfiguracji: ${problems}`);
  }
  return check("ok", "Serwery MCP", count === 0 ? "brak skonfigurowanych serwerów" : `skonfigurowane: ${count}`);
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
    deps.out(DOCTOR_USAGE);
    return 0;
  }
  if (args.length > 0) {
    deps.out(DOCTOR_USAGE);
    return 2;
  }
  const checks = await runDoctorChecks(deps);
  for (const item of checks) deps.out(`${MARKS[item.state]} ${item.name}: ${item.detail}`);
  const errors = checks.filter((item) => item.state === "błąd").length;
  const warnings = checks.filter((item) => item.state === "uwaga").length;
  deps.out("");
  deps.out(errors === 0 ? `Wynik: bez błędów (uwagi: ${warnings}).` : `Wynik: błędy: ${errors}, uwagi: ${warnings}.`);
  return errors === 0 ? 0 : 1;
}

export { DOCTOR_USAGE, runDoctor, runDoctorChecks };
export type { CheckState, DoctorCheck, DoctorDeps };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
