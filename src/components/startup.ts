// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: components/startup.
// Odpowiedzialność: wymusza komplet komponentów przy każdym uruchomieniu skompilowanego pliku wykonywalnego.
//   Przed jakąkolwiek pracą sesji moduł sprawdza komponenty według manifestu, przywraca brakujące albo
//   uszkodzone z zawartości osadzonej w pliku i dopiero wtedy uruchamia właściwy punkt wejścia. Gdy
//   instalacja się nie powiedzie, moduł zgłasza nazwę komponentu i przyczynę, a sesja nie startuje.
//   Wymuszania nie wyłącza żadne ustawienie ani zmienna środowiskowa.
// Zależności: components/bundled, components/install, components/manifest, components/paths, components/target.
// Autor: Danaco Official — Danaco Agent.
// Licencja: licencja własnościowa Danaco.

import { bundledComponentManifest } from "./bundled.ts";
import { ComponentInstallError, ensureComponents } from "./install.ts";
import type { EmbeddedSources, InstallReport } from "./install.ts";
import type { ComponentManifest } from "./manifest.ts";
import { componentsDirectory } from "./paths.ts";
import { currentComponentTarget } from "./target.ts";

/** Interfejs opisuje zależności wymuszenia komponentów, które testy podmieniają. */
interface EnforceDeps {
  readonly manifest?: ComponentManifest;
  readonly directory?: string;
  readonly platform?: string;
  readonly arch?: string;
  readonly log?: (line: string) => void;
}

/**
 * Sprawdza komponenty bieżącego celu i przywraca brakujące albo uszkodzone z zawartości osadzonej.
 *
 * @param sources Osadzone źródła zawartości plików komponentów.
 * @param deps Zależności podmieniane w testach.
 * @returns Raport instalacji.
 * @throws ComponentInstallError Gdy cel nie jest obsługiwany, brakuje osadzonej zawartości albo zapis się nie powiedzie.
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
    ...(deps.log === undefined ? {} : { log: deps.log }),
  });
}

/**
 * Uruchamia właściwy punkt wejścia po wymuszeniu komponentów. Przy błędzie instalacji funkcja wypisuje
 * nazwę komponentu i przyczynę na wyjściu błędów, kończy proces kodem 1 i nie uruchamia punktu wejścia.
 *
 * @param sources Osadzone źródła zawartości plików komponentów.
 * @param next Funkcja uruchamiająca właściwy punkt wejścia.
 */
async function startWithComponents(sources: EmbeddedSources, next: () => Promise<unknown>): Promise<void> {
  try {
    await enforceComponents(sources, { log: (line) => void process.stderr.write(`Danaco Code: ${line}\n`) });
  } catch (error) {
    const reason = error instanceof ComponentInstallError ? error.message : `komponenty: ${error instanceof Error ? error.message : String(error)}`;
    process.stderr.write(`Danaco Code: sesja nie została uruchomiona, ${reason}\n`);
    process.exit(1);
  }
  await next();
}

export { enforceComponents, startWithComponents };
export type { EnforceDeps };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
