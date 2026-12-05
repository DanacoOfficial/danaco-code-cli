// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/components/system.ts
// Responsibility:   obsługuje programy systemowe, które normalnie instaluje menedżer pakietów systemu, czyli klienta OpenSSH, git, GnuPG, rsync i archiwizator 7z. Moduł wykrywa braki wykrywaczem zdolności hosta, buduje plan instalacji i wykonuje go menedżerem pakietów systemu, gdy proces ma do tego uprawnienia. Gdy uprawnień brakuje, moduł zwraca dokładne polecenie, które użytkownik wykonuje samodzielnie. Moduł udostępnia także katalog narzędzi dociąganych w paczkach, który trafia na początek zmiennej PATH.
// Dependencies:     core/host-capabilities oraz moduły node:path.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { processEnvironment } from "@danaco-code-cli/config/environment.ts";
import { delimiter, join } from "node:path";
import { DEFAULT_PROBES, planProvisioning, probeHostCapabilities } from "../core/host-capabilities.ts";
import type { CapabilityProbe, ProvisioningPlan } from "../core/host-capabilities.ts";

/** Stała zawiera nazwę podkatalogu katalogu komponentów, w którym leżą dociągane programy wykonywalne. */
const TOOLS_DIRECTORY_NAME = "bin";

/** Stała zawiera sondy programów dodatkowych względem wykrywacza zdolności hosta: git, rsync i archiwizator 7z. */
const EXTRA_PROBES: readonly CapabilityProbe[] = [
  {
    capability: "git",
    binaries: ["git"],
    need: "recommended",
    purpose: "obsługa repozytoriów git",
    packages: { "apt-get": ["git"], dnf: ["git"], pacman: ["git"], zypper: ["git"], apk: ["git"], brew: ["git"] },
  },
  {
    capability: "rsync",
    binaries: ["rsync"],
    need: "recommended",
    purpose: "synchronizacja plików z celami zdalnymi",
    packages: { "apt-get": ["rsync"], dnf: ["rsync"], pacman: ["rsync"], zypper: ["rsync"], apk: ["rsync"], brew: ["rsync"] },
  },
  {
    capability: "archive-7z",
    binaries: ["7zz", "7z", "7za"],
    need: "optional",
    purpose: "odczyt archiwów 7z",
    packages: { "apt-get": ["p7zip-full"], dnf: ["p7zip"], pacman: ["7zip"], zypper: ["7zip"], apk: ["7zip"], brew: ["sevenzip"] },
  },
];

/** Interfejs opisuje polecenie instalacji, którego proces nie może wykonać samodzielnie z powodu braku uprawnień. */
interface PendingInstall {
  readonly packages: readonly string[];
  readonly command: string;
}

/** Interfejs opisuje wynik obsługi programów systemowych. */
interface SystemOutcome {
  readonly missing: readonly string[];
  readonly installed: readonly string[];
  readonly pending: readonly PendingInstall[];
  readonly manual: readonly string[];
}

/** Interfejs opisuje zależności obsługi programów systemowych, które testy podmieniają. */
interface SystemDeps {
  readonly which?: (binary: string) => string | null;
  readonly platform?: string;
  readonly arch?: string;
  readonly isPrivileged?: () => boolean;
  readonly run?: (argv: readonly string[]) => Promise<number>;
  readonly log?: (line: string) => void;
}

/**
 * Buduje plan instalacji programów systemowych na podstawie wykrytych braków. Plan obejmuje zdolności wymagane
 * i zalecane; zdolności opcjonalne nie trafiają do planu.
 *
 * @param deps Zależności wykrywania, podmieniane w testach.
 * @returns Plan instalacji z pakietami systemowymi i krokami ręcznymi.
 */
function planSystemPrograms(deps: Pick<SystemDeps, "which" | "platform" | "arch"> = {}): ProvisioningPlan {
  const report = probeHostCapabilities({
    probes: [...DEFAULT_PROBES, ...EXTRA_PROBES],
    ...(deps.which === undefined ? {} : { which: deps.which }),
    ...(deps.platform === undefined ? {} : { platform: deps.platform }),
    ...(deps.arch === undefined ? {} : { arch: deps.arch }),
  });
  return planProvisioning(report);
}

function defaultPrivileged(): boolean {
  return typeof process.getuid === "function" && process.getuid() === 0;
}

async function defaultRun(argv: readonly string[]): Promise<number> {
  const child = Bun.spawn([...argv], { stdin: "ignore", stdout: "ignore", stderr: "inherit" });
  return child.exited;
}

/**
 * Wykonuje plan instalacji programów systemowych. Menedżer pakietów systemu jest uruchamiany wtedy, gdy proces
 * ma uprawnienia administratora albo menedżer nie wymaga ich (Homebrew). W pozostałych przypadkach funkcja
 * zwraca dokładne polecenie z przedrostkiem sudo.
 *
 * @param plan Plan instalacji z wykrywacza zdolności hosta.
 * @param deps Zależności wykonania, podmieniane w testach.
 * @returns Wynik: zainstalowane pakiety, polecenia do wykonania ręcznego i zdolności bez ścieżki automatycznej.
 */
async function applySystemPlan(plan: ProvisioningPlan, deps: SystemDeps = {}): Promise<SystemOutcome> {
  const privileged = (deps.isPrivileged ?? defaultPrivileged)();
  const run = deps.run ?? defaultRun;
  const installed: string[] = [];
  const pending: PendingInstall[] = [];
  for (const group of plan.systemPackages) {
    const direct = privileged || group.manager === "brew";
    if (direct) {
      deps.log?.(`instalacja programów systemowych: ${group.command}`);
      const code = await run(group.command.split(" ")).catch(() => 1);
      if (code === 0) {
        installed.push(...group.packages);
        continue;
      }
      deps.log?.(`instalacja programów systemowych nie powiodła się (kod ${code}); należy wykonać polecenie samodzielnie`);
    }
    pending.push({ packages: group.packages, command: direct ? group.command : `sudo ${group.command}` });
  }
  return { missing: plan.steps.map((step) => step.capability), installed, pending, manual: plan.manual };
}

/**
 * Dodaje katalog narzędzi dociąganych w paczkach na początek zmiennej PATH procesu.
 *
 * @param directory Katalog komponentów produktu.
 * @param env Zmienne środowiskowe procesu, które funkcja zmienia.
 * @returns Ścieżka katalogu narzędzi.
 */
function prependToolsPath(directory: string, env: Record<string, string | undefined> = processEnvironment()): string {
  const tools = join(directory, TOOLS_DIRECTORY_NAME);
  const current = env["PATH"] ?? "";
  if (!current.split(delimiter).includes(tools)) env["PATH"] = current === "" ? tools : `${tools}${delimiter}${current}`;
  return tools;
}

export { EXTRA_PROBES, TOOLS_DIRECTORY_NAME, applySystemPlan, planSystemPrograms, prependToolsPath };
export type { PendingInstall, SystemDeps, SystemOutcome };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
