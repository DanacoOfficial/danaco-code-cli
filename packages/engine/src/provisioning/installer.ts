// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/provisioning/installer.ts
// Responsibility:   orkiestruje obowiązkowy krok instalacji komponentów — dla każdego wymaganego komponentu sprawdza obecność w składzie, a przy braku dociąga go równolegle z podpisanego źródła, weryfikuje podpis i umieszcza w katalogu danych; brak komponentu zawsze prowadzi do instalacji, nigdy do obniżenia funkcji, a wynik całości jest raportowany w stałym kształcie.
// Dependencies:     config/env, provisioning/download, provisioning/errors, provisioning/manifest, provisioning/source, provisioning/store, provisioning/verify.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { processEnvironment } from "@danaco-code-cli/config/environment.ts";
import type { EnvSource } from "@danaco-code-cli/config/env.ts";
import { downloadComponent, runPool } from "./download.ts";
import type { DownloadDeps } from "./download.ts";
import { ProvisioningError, SignatureRejectedError } from "./errors.ts";
import type { ProvisioningManifest, RequiredComponent } from "./manifest.ts";
import { resolveProvisioningConfig } from "./source.ts";
import type { ProvisioningConfig } from "./source.ts";
import { DEFAULT_STORE_DEPS, isComponentInstalled, writeComponent } from "./store.ts";
import type { StoreDeps } from "./store.ts";
import { resolveVerification, verifyComponentSignature } from "./verify.ts";
import type { VerificationContext } from "./verify.ts";

/**
 * Stan pojedynczego komponentu po zakończeniu kroku instalacji.
 */
type ComponentStatus = "already-present" | "installed" | "failed";

/**
 * Wynik przetworzenia pojedynczego komponentu w kroku instalacji.
 */
interface ComponentOutcome {
  readonly id: string;
  readonly version: string;
  readonly purpose: string;
  readonly status: ComponentStatus;
  readonly path?: string;
  readonly reason?: string;
}

/**
 * Zbiorczy raport obowiązkowego kroku instalacji komponentów.
 */
interface InstallReport {
  readonly ok: boolean;
  readonly components: readonly ComponentOutcome[];
  readonly installed: number;
  readonly alreadyPresent: number;
  readonly failed: number;
}

/**
 * Opcje kroku instalacji. Konfiguracja, zależności i kontekst weryfikacji mogą zostać dostarczone
 * jawnie; pominięte wartości są rozwiązywane z konfiguracji środowiska.
 */
interface InstallOptions {
  readonly manifest: ProvisioningManifest;
  readonly config?: ProvisioningConfig;
  readonly env?: EnvSource;
  readonly download?: DownloadDeps;
  readonly store?: StoreDeps;
  readonly verification?: VerificationContext;
}

function errorReason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function installComponent(
  component: RequiredComponent,
  config: ProvisioningConfig,
  downloadDeps: DownloadDeps,
  storeDeps: StoreDeps,
  verification: VerificationContext | undefined,
): Promise<ComponentOutcome> {
  const base = { id: component.id, version: component.version, purpose: component.purpose };
  try {
    if (await isComponentInstalled(config, component, storeDeps)) {
      return { ...base, status: "already-present" };
    }
    const bytes = await downloadComponent(component, config, downloadDeps);
    if (verification !== undefined && verification.policy !== "off") {
      const result = await verifyComponentSignature(bytes, component, verification);
      if (!result.accepted) throw new SignatureRejectedError(component.id, result.reason);
    }
    const path = await writeComponent(config, component, bytes, storeDeps);
    return { ...base, status: "installed", path };
  } catch (error) {
    return { ...base, status: "failed", reason: errorReason(error) };
  }
}

async function resolveContext(options: InstallOptions): Promise<{
  config: ProvisioningConfig;
  downloadDeps: DownloadDeps;
  storeDeps: StoreDeps;
  verification: VerificationContext | undefined;
}> {
  const env = options.env ?? processEnvironment();
  const config = options.config ?? resolveProvisioningConfig(env);
  const verification = options.verification ?? (config.verifyPolicy !== "off" ? await resolveVerification(config, env) : undefined);
  return {
    config,
    downloadDeps: options.download ?? {},
    storeDeps: options.store ?? DEFAULT_STORE_DEPS,
    verification,
  };
}

function summarize(components: readonly ComponentOutcome[]): InstallReport {
  let installed = 0;
  let alreadyPresent = 0;
  let failed = 0;
  for (const component of components) {
    if (component.status === "installed") installed += 1;
    else if (component.status === "already-present") alreadyPresent += 1;
    else failed += 1;
  }
  return { ok: failed === 0, components, installed, alreadyPresent, failed };
}

/**
 * Wykonuje obowiązkowy krok instalacji wszystkich komponentów z manifestu równolegle, z
 * ograniczeniem liczby równoczesnych pobrań konfiguracją. Każdy komponent jest sprawdzany pod kątem
 * obecności, a przy braku dociągany, weryfikowany i składowany; funkcja nie wyłącza żadnego
 * komponentu, a niepowodzenia zbiera do raportu.
 *
 * @param options Opcje kroku instalacji z manifestem i opcjonalnymi zależnościami.
 * @returns Raport z wynikiem każdego komponentu oraz zbiorczym stanem kroku.
 */
async function install(options: InstallOptions): Promise<InstallReport> {
  const { config, downloadDeps, storeDeps, verification } = await resolveContext(options);
  const outcomes = await runPool(
    options.manifest.components,
    config.concurrency,
    (component) => installComponent(component, config, downloadDeps, storeDeps, verification),
  );
  return summarize(outcomes);
}

/**
 * Wykonuje obowiązkowy krok instalacji i zgłasza błąd, gdy którykolwiek komponent nie został
 * dostarczony. Stosuje się tam, gdzie brak komponentu musi przerwać instalację produktu.
 *
 * @param options Opcje kroku instalacji z manifestem i opcjonalnymi zależnościami.
 * @returns Raport kroku instalacji, gdy wszystkie komponenty są dostępne.
 * @throws {@link ProvisioningError} Gdy co najmniej jeden komponent nie został dostarczony.
 */
async function ensureProvisioned(options: InstallOptions): Promise<InstallReport> {
  const report = await install(options);
  if (!report.ok) {
    const failed = report.components.filter((component) => component.status === "failed").map((component) => component.id);
    throw new ProvisioningError("ERR_PROVISIONING_INCOMPLETE", `obowiązkowe komponenty nie zostały dostarczone: ${failed.join(", ")}`);
  }
  return report;
}

export { install, ensureProvisioned };
export type { InstallOptions, InstallReport, ComponentOutcome, ComponentStatus };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
