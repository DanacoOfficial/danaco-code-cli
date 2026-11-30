// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: provisioning/plan (sektor provisioning Danaco Code).
// Odpowiedzialność: moduł przyjmuje plan provisioningu wyliczony przez wykrywacz zdolności hosta i
//   wykonuje jego część należącą do sektora, czyli dociągnięcie komponentów obowiązkowych przez
//   procedurę instalacji. Pakiety systemowe i czynności ręczne wymagają uprawnień albo decyzji
//   operatora, więc moduł zwraca je w wyniku bez wykonywania. Moduł udostępnia także wywołanie
//   zwrotne informujące wykrywacz zdolności, które komponenty znajdują się już w składzie.
// Zależności: typy planu z sektora core (host-capabilities), procedura instalacji i skład komponentów
//   sektora provisioning oraz odczyt manifestu ze źródła wskazanego konfiguracją.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.2.0.
// Licencja: licencja własnościowa Danaco.
// -----------------------------------------------------------------------------

import type { ProvisioningPlan } from "../core/host-capabilities.ts";
import type { EnvSource } from "../config/env.ts";
import { install } from "./installer.ts";
import type { InstallOptions, InstallReport } from "./installer.ts";
import { loadManifest } from "./manifest.ts";
import type { ManifestSourceDeps, ProvisioningManifest } from "./manifest.ts";
import { resolveProvisioningConfig } from "./source.ts";
import type { ProvisioningConfig } from "./source.ts";
import { DEFAULT_STORE_DEPS, isComponentInstalled } from "./store.ts";
import type { StoreDeps } from "./store.ts";

/**
 * Wynik wykonania planu provisioningu.
 *
 * Pole `report` zawiera raport instalacji komponentów albo wartość `null`, gdy plan nie zawierał
 * komponentów do dociągnięcia. Pole `components` zawiera identyfikatory komponentów, które plan
 * wskazał i które występują w manifeście. Pole `unknownComponents` zawiera identyfikatory wskazane
 * przez plan, których manifest nie zawiera. Pole `systemPackages` i pole `manual` przenoszą z planu
 * czynności pozostawione operatorowi. Pole `ok` jest prawdziwe, gdy wszystkie komponenty planu zostały
 * dostarczone. Pole `complete` jest prawdziwe, gdy ponadto operatorowi nie pozostała żadna czynność.
 */
interface PlanOutcome {
  readonly report: InstallReport | null;
  readonly components: readonly string[];
  readonly unknownComponents: readonly string[];
  readonly systemPackages: ProvisioningPlan["systemPackages"];
  readonly manual: readonly string[];
  readonly ok: boolean;
  readonly complete: boolean;
}

/**
 * Opcje wykonania planu provisioningu: opcje instalacji komponentów bez manifestu, który jest
 * przekazywany osobno jako całość, oraz ten manifest.
 */
interface ApplyPlanOptions extends Omit<InstallOptions, "manifest"> {
  readonly manifest: ProvisioningManifest;
}

/**
 * Zawęża manifest do komponentów wskazanych przez plan, zachowując kolejność manifestu.
 *
 * @param manifest Manifest obowiązkowych komponentów.
 * @param plan Plan provisioningu.
 * @returns Manifest zawierający wyłącznie komponenty planu.
 */
function manifestForPlan(manifest: ProvisioningManifest, plan: ProvisioningPlan): ProvisioningManifest {
  const wanted = new Set(plan.components);
  return { components: manifest.components.filter((component) => wanted.has(component.id)) };
}

/**
 * Wykonuje część planu provisioningu należącą do sektora: dociąga wskazane komponenty przez procedurę
 * instalacji. Pakiety systemowe i czynności ręczne są przekazywane w wyniku bez wykonania.
 *
 * @param plan Plan provisioningu wyliczony przez wykrywacz zdolności hosta.
 * @param options Manifest komponentów oraz opcje instalacji.
 * @returns Wynik wykonania planu.
 */
async function applyProvisioningPlan(plan: ProvisioningPlan, options: ApplyPlanOptions): Promise<PlanOutcome> {
  const { manifest, ...rest } = options;
  const known = new Set(manifest.components.map((component) => component.id));
  const unknownComponents = plan.components.filter((id) => !known.has(id));
  const narrowed = manifestForPlan(manifest, plan);
  const report = narrowed.components.length > 0 ? await install({ ...rest, manifest: narrowed }) : null;
  const ok = unknownComponents.length === 0 && (report === null || report.ok);
  return {
    report,
    components: narrowed.components.map((component) => component.id),
    unknownComponents,
    systemPackages: plan.systemPackages,
    manual: plan.manual,
    ok,
    complete: ok && plan.systemPackages.length === 0 && plan.manual.length === 0,
  };
}

/**
 * Buduje wywołanie zwrotne przekazywane wykrywaczowi zdolności hosta, które rozstrzyga, czy komponent
 * o podanym identyfikatorze znajduje się w składzie komponentów i jest spójny z manifestem.
 *
 * @param manifest Manifest obowiązkowych komponentów.
 * @param config Rozwiązana konfiguracja sektora provisioningu.
 * @param store Zależności składu komponentów; domyślnie skład lokalny.
 * @returns Funkcja zwracająca wartość prawdziwą, gdy komponent jest zainstalowany.
 */
function provisionedProbe(manifest: ProvisioningManifest, config: ProvisioningConfig, store: StoreDeps = DEFAULT_STORE_DEPS): (component: string) => Promise<boolean> {
  return async (id) => {
    const component = manifest.components.find((item) => item.id === id);
    return component !== undefined && (await isComponentInstalled(config, component, store));
  };
}

/** Domyślne zależności odczytu manifestu: plik lokalny i zasób sieciowy. */
const DEFAULT_MANIFEST_DEPS: ManifestSourceDeps = {
  readFile: (path) => Bun.file(path).text(),
  fetchText: async (url) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error("odpowiedź " + String(response.status) + " dla " + url);
    return response.text();
  },
};

/**
 * Odczytuje manifest ze źródła wskazanego konfiguracją. Brak źródła albo nieprawidłowa treść daje
 * wartość `null`, ponieważ wywołujący (na przykład polecenie diagnostyczne) ma wtedy przedstawić
 * stan bez manifestu, a nie przerwać pracę.
 *
 * @param env Źródło zmiennych środowiskowych z konfiguracją provisioningu.
 * @param deps Zależności odczytu manifestu; domyślnie plik lokalny i zasób sieciowy.
 * @returns Manifest i konfiguracja albo wartość `null`, gdy manifest jest niedostępny.
 */
async function tryLoadManifest(env: EnvSource = process.env, deps: ManifestSourceDeps = DEFAULT_MANIFEST_DEPS): Promise<{ manifest: ProvisioningManifest; config: ProvisioningConfig } | null> {
  const config = resolveProvisioningConfig(env);
  try {
    return { manifest: await loadManifest(config, deps), config };
  } catch {
    return null;
  }
}

export { DEFAULT_MANIFEST_DEPS, applyProvisioningPlan, manifestForPlan, provisionedProbe, tryLoadManifest };
export type { ApplyPlanOptions, PlanOutcome };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
// -----------------------------------------------------------------------------
