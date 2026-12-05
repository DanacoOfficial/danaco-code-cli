// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/provision.ts
// Responsibility:   Moduł provision.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/provision — plan przygotowania świeżego hosta do budowy maszyn puli lokalnej.
 *
 * Odpowiedzialność: moduł wykrywa brak środowiska kontenerów, brak akceleracji sprzętowej oraz brak katalogu
 * wzorców, składa z nich plan przygotowania hosta i opisuje go na potrzeby oceny zdolności puli. Wykrywanie jest
 * wyłącznie odczytem stanu hosta. Wykonanie planu jest osobną operacją, która każdy krok instalacji uruchamia
 * dopiero po uzyskaniu zgody, a zasilenie katalogu wzorców powierza przekazanej funkcji synchronizacji.
 *
 * Zależności: moduł korzysta z raportu zdolności hosta rdzenia (tylko odczyt), z typów kontekstu narzędzia oraz
 * z typu wybranej akceleracji.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { basename } from "node:path";
import { capabilityAvailable } from "../../../../core/host-capabilities.ts";
import type { HostCapabilitiesReport } from "../../../../core/host-capabilities.ts";
import type { ToolContext } from "../../core/index.ts";
import type { Acceleration } from "./acceleration.ts";

/** To identyfikator kroku planu: instalacja środowiska kontenerów, akceleracja sprzętowa albo zasilenie katalogu wzorców. */
type ProvisionStepId = "container-runtime" | "acceleration" | "catalog";

/**
 * To krok planu przygotowania hosta. Pole `description` opisuje krok dla Operatora, pole `command` zawiera polecenie
 * instalacji albo wartość pustą, gdy krok wymaga działania ręcznego lub synchronizacji, a pole `privileged`
 * informuje, że polecenie wymaga uprawnień administratora.
 */
interface ProvisionStep {
  id: ProvisionStepId;
  description: string;
  command: string[] | null;
  privileged: boolean;
}

/** Plan przygotowania hosta jako uporządkowana lista kroków; lista pusta oznacza host gotowy. */
interface ProvisionPlan {
  steps: ProvisionStep[];
}

/**
 * To dane planowania. Pole `report` zawiera raport zdolności hosta, pole `acceleration` wybraną akcelerację albo
 * wartość pustą, gdy stos nie korzysta z akceleracji sprzętowej, pole `platform` system hosta, pole
 * `catalogPresent` obecność katalogu wzorców na hoście, a pole `catalogTransports` liczbę dostępnych transportów
 * synchronizacji katalogu.
 */
interface ProvisionInput {
  report: HostCapabilitiesReport;
  acceleration: Acceleration | null;
  platform: string;
  catalogPresent: boolean;
  catalogTransports: number;
}

/** To wynik wykonania kroku: wykonany, zakończony błędem, odrzucony przez zgodę albo wymagający działania ręcznego. */
interface ProvisionOutcome {
  id: ProvisionStepId;
  status: "done" | "failed" | "denied" | "manual";
}

/** To odwzorowanie nazwy menedżera pakietów na polecenie instalacji oraz pakiet środowiska kontenerów. */
const INSTALLERS: Readonly<Record<string, { prefix: readonly string[]; container: string; privileged: boolean }>> = {
  "apt-get": { prefix: ["apt-get", "install", "-y"], container: "docker.io", privileged: true },
  dnf: { prefix: ["dnf", "install", "-y"], container: "podman", privileged: true },
  pacman: { prefix: ["pacman", "-S", "--noconfirm"], container: "podman", privileged: true },
  zypper: { prefix: ["zypper", "--non-interactive", "install"], container: "podman", privileged: true },
  apk: { prefix: ["apk", "add"], container: "podman", privileged: true },
  brew: { prefix: ["brew", "install"], container: "podman", privileged: false },
};

/**
 * Wyznacza nazwę menedżera pakietów hosta na podstawie raportu zdolności.
 *
 * @param report Raport zdolności hosta.
 * @returns Nazwa menedżera pakietów albo wartość pusta, gdy żaden nie został wykryty.
 */
function packageManager(report: HostCapabilitiesReport): string | undefined {
  const status = report.capabilities.find((item) => item.capability === "package-manager" && item.available);
  return status?.path === undefined ? undefined : basename(status.path);
}

/**
 * Składa krok instalacji środowiska kontenerów dla wykrytego menedżera pakietów albo krok ręczny, gdy menedżera
 * pakietów nie wykryto.
 *
 * @param report Raport zdolności hosta.
 * @returns Krok instalacji środowiska kontenerów.
 */
function containerStep(report: HostCapabilitiesReport): ProvisionStep {
  const manager = packageManager(report);
  const installer = manager === undefined ? undefined : INSTALLERS[manager];
  if (installer === undefined) {
    return { id: "container-runtime", description: "brak środowiska kontenerów (docker albo podman); zainstaluj je ręcznie, ponieważ menedżer pakietów hosta nie został rozpoznany", command: null, privileged: false };
  }
  return {
    id: "container-runtime",
    description: "brak środowiska kontenerów (docker albo podman); instalacja pakietu " + installer.container + " menedżerem " + String(manager),
    command: [...installer.prefix, installer.container],
    privileged: installer.privileged,
  };
}

/**
 * Składa opis działania ręcznego przy braku akceleracji sprzętowej, właściwy dla systemu hosta.
 *
 * @param platform System hosta.
 * @param acceleration Wybrana akceleracja.
 * @returns Opis działania ręcznego.
 */
function accelerationText(platform: string, acceleration: Acceleration): string {
  const advice = platform === "linux" ? "włącz wirtualizację sprzętową w firmware i nadaj kontu dostęp do urządzenia akceleracji" : platform === "darwin" ? "użyj hosta z obsługą frameworku wirtualizacji systemu" : platform === "win32" ? "włącz platformę hypervisora systemu Windows" : "użyj hosta z obsługą wirtualizacji sprzętowej";
  return acceleration.warning + "; " + advice;
}

/**
 * Składa plan przygotowania hosta. Plan jest wyłącznie opisem: niczego nie instaluje i nie zmienia stanu hosta.
 *
 * @param input Dane planowania.
 * @returns Plan przygotowania hosta.
 */
function planProvision(input: ProvisionInput): ProvisionPlan {
  const steps: ProvisionStep[] = [];
  if (!capabilityAvailable(input.report, "containers")) steps.push(containerStep(input.report));
  if (input.acceleration !== null && !input.acceleration.hardware) steps.push({ id: "acceleration", description: accelerationText(input.platform, input.acceleration), command: null, privileged: false });
  if (!input.catalogPresent && input.catalogTransports > 0) steps.push({ id: "catalog", description: "brak katalogu wzorców na hoście; zasilenie z dostępnego transportu synchronizacji", command: null, privileged: false });
  return { steps };
}

/**
 * Składa jednowierszowy opis planu na potrzeby oceny zdolności puli.
 *
 * @param plan Plan przygotowania hosta.
 * @returns Opis planu albo ciąg pusty, gdy plan nie ma kroków.
 */
function describePlan(plan: ProvisionPlan): string {
  return plan.steps.map((step) => step.id + ": " + step.description + (step.command === null ? "" : " (" + step.command.join(" ") + ")")).join(" | ");
}

/**
 * Wykonuje plan przygotowania hosta. Każdy krok z poleceniem instalacji jest uruchamiany dopiero po uzyskaniu zgody
 * na wykonanie polecenia; krok katalogu wzorców wykonuje przekazana funkcja synchronizacji, a krok bez polecenia
 * jest raportowany jako wymagający działania ręcznego.
 *
 * @param context Kontekst narzędzia dostarczający zgody oraz uruchamianie procesów.
 * @param plan Plan przygotowania hosta.
 * @param sync Funkcja zasilająca katalog wzorców; sama żąda zgody na dostęp do sieci.
 * @returns Wyniki kroków w kolejności planu.
 */
async function applyProvision(context: ToolContext, plan: ProvisionPlan, sync: () => Promise<void>): Promise<ProvisionOutcome[]> {
  const outcomes: ProvisionOutcome[] = [];
  for (const step of plan.steps) {
    if (step.id === "catalog") {
      await sync();
      outcomes.push({ id: step.id, status: "done" });
    } else if (step.command === null) {
      outcomes.push({ id: step.id, status: "manual" });
    } else {
      const decision = await context.permission({ tool: context.call.tool, sideEffects: "exec", input: { step: step.id }, target: step.command.join(" ") });
      if (decision.behavior !== "allow") {
        outcomes.push({ id: step.id, status: "denied" });
      } else {
        const outcome = await context.spawn({ argv: step.command });
        outcomes.push({ id: step.id, status: outcome.exitCode === 0 && !outcome.timedOut ? "done" : "failed" });
      }
    }
  }
  return outcomes;
}

export { INSTALLERS, packageManager, planProvision, describePlan, applyProvision };
export type { ProvisionStepId, ProvisionStep, ProvisionPlan, ProvisionInput, ProvisionOutcome };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
