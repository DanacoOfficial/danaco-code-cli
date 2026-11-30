// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: components/startup.
// Odpowiedzialność: wymusza komplet komponentów przy każdym uruchomieniu skompilowanego pliku wykonywalnego, czyli
//   przy pierwszym uruchomieniu i zawsze, gdy komponentu brakuje albo jest uszkodzony. Przed jakąkolwiek pracą
//   sesji moduł sprawdza komponenty według manifestu, odtwarza osadzone z zawartości pliku, dociąga pobierane
//   z punktu dystrybucji i dopiero wtedy uruchamia właściwy punkt wejścia. Gdy komplet nie powstanie, moduł zgłasza
//   listę brakujących komponentów i przyczynę, a sesja nie startuje. Wymuszania nie wyłącza żadne ustawienie.
//   Po zainstalowaniu komponentów moduł obsługuje programy systemowe: instaluje je menedżerem pakietów systemu
//   albo podaje dokładne polecenie instalacji.
// Zależności: components/bundled, components/install, components/manifest, components/paths, components/system,
//   components/target oraz components/distribution.
// Autor: Danaco Official — Danaco Agent.
// Licencja: licencja własnościowa Danaco.

import type { EnvSource } from "../config/env.ts";
import { bundledComponentManifest } from "./bundled.ts";
import { ComponentInstallError, ComponentsUnavailableError, ensureComponents } from "./install.ts";
import type { EmbeddedSources, InstallReport } from "./install.ts";
import type { FetchFunction } from "./distribution.ts";
import type { ComponentManifest } from "./manifest.ts";
import { componentsDirectory } from "./paths.ts";
import { applySystemPlan, planSystemPrograms, prependToolsPath } from "./system.ts";
import type { SystemDeps } from "./system.ts";
import { currentComponentTarget } from "./target.ts";

/** Interfejs opisuje zależności wymuszenia komponentów, które testy podmieniają. */
interface EnforceDeps {
  readonly manifest?: ComponentManifest;
  readonly directory?: string;
  readonly platform?: string;
  readonly arch?: string;
  readonly env?: EnvSource;
  readonly publicKey?: string;
  readonly token?: string;
  readonly fetcher?: FetchFunction;
  readonly retries?: number;
  readonly retryDelayMs?: number;
  readonly sleep?: (milliseconds: number) => Promise<void>;
  readonly log?: (line: string) => void;
}

/**
 * Sprawdza komponenty bieżącego celu, odtwarza osadzone i dociąga pobierane.
 *
 * @param sources Osadzone źródła zawartości plików komponentów.
 * @param deps Zależności podmieniane w testach.
 * @returns Raport instalacji.
 * @throws ComponentInstallError Gdy cel nie jest obsługiwany, brakuje osadzonej zawartości albo zapis się nie powiedzie.
 * @throws ComponentsUnavailableError Gdy komponentów pobieranych nie da się dociągnąć.
 */
async function enforceComponents(sources: EmbeddedSources, deps: EnforceDeps = {}): Promise<InstallReport> {
  const target = currentComponentTarget(deps.platform, deps.arch);
  if (target === undefined) {
    throw new ComponentInstallError("Code CLI", "-", `system ${deps.platform ?? process.platform} i architektura ${deps.arch ?? process.arch} nie mają zestawu komponentów`);
  }
  return ensureComponents({
    manifest: deps.manifest ?? bundledComponentManifest(),
    target,
    directory: deps.directory ?? componentsDirectory(),
    sources,
    ...(deps.env === undefined ? {} : { env: deps.env }),
    ...(deps.publicKey === undefined ? {} : { publicKey: deps.publicKey }),
    ...(deps.token === undefined ? {} : { token: deps.token }),
    ...(deps.fetcher === undefined ? {} : { fetcher: deps.fetcher }),
    ...(deps.retries === undefined ? {} : { retries: deps.retries }),
    ...(deps.retryDelayMs === undefined ? {} : { retryDelayMs: deps.retryDelayMs }),
    ...(deps.sleep === undefined ? {} : { sleep: deps.sleep }),
    ...(deps.log === undefined ? {} : { log: deps.log }),
  });
}

/**
 * Wypisuje wynik obsługi programów systemowych: polecenia do wykonania samodzielnie i zdolności bez ścieżki automatycznej.
 *
 * @param deps Zależności obsługi programów systemowych.
 * @param log Funkcja wypisująca wiersz.
 */
async function reportSystemPrograms(deps: SystemDeps, log: (line: string) => void): Promise<void> {
  const plan = planSystemPrograms(deps);
  if (plan.steps.length === 0) return;
  const outcome = await applySystemPlan(plan, { ...deps, log });
  for (const item of outcome.pending) log(`brakuje programów systemowych (${item.packages.join(", ")}); polecenie instalacji: ${item.command}`);
  for (const name of outcome.manual) log(`brakuje programu systemowego „${name}”, którego nie da się zainstalować automatycznie; należy zainstalować go ręcznie`);
}

/**
 * Uruchamia właściwy punkt wejścia po wymuszeniu komponentów. Przy błędzie instalacji funkcja wypisuje
 * listę brakujących komponentów i przyczynę na wyjściu błędów, kończy proces kodem 1 i nie uruchamia punktu wejścia.
 *
 * @param sources Osadzone źródła zawartości plików komponentów.
 * @param next Funkcja uruchamiająca właściwy punkt wejścia.
 * @param publicKey Klucz publiczny Danaco wpisany w czasie budowy pliku wykonywalnego albo `undefined`, gdy używana jest wartość produktu w kodzie.
 */
async function startWithComponents(sources: EmbeddedSources, next: () => Promise<unknown>, publicKey?: string): Promise<void> {
  const log = (line: string): void => void process.stderr.write(`Danaco Code: ${line}\n`);
  try {
    await enforceComponents(sources, { log, ...(publicKey === undefined ? {} : { publicKey }) });
  } catch (error) {
    const reason = error instanceof ComponentInstallError || error instanceof ComponentsUnavailableError ? error.message : `komponenty: ${error instanceof Error ? error.message : String(error)}`;
    process.stderr.write(`Danaco Code: sesja nie została uruchomiona, ${reason}\n`);
    process.exit(1);
  }
  prependToolsPath(componentsDirectory());
  await reportSystemPrograms({}, log).catch(() => undefined);
  await next();
}

export { enforceComponents, reportSystemPrograms, startWithComponents };
export type { EnforceDeps };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
