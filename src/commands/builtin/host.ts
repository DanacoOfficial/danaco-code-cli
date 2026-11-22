// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.2.0
//
// Moduł: wbudowane polecenie diagnostyczne zdolności hosta „/host” Danaco Code.
// Odpowiedzialność: moduł udostępnia polecenie przedstawiające raport zdolności hosta (programy
// OpenSSH, GnuPG, magazyn sekretów, QEMU, środowiska kontenerowe, komponenty natywne), listę braków
// oraz plan provisioningu. Polecenie wyłącznie odczytuje stan hosta i niczego nie instaluje.
// Zależności: moduł korzysta z wykrywacza zdolności hosta sektora core, z odczytu manifestu i składu
// komponentów sektora provisioning oraz z typów poleceń.

import { missingCapabilities, planProvisioning, probeHostRuntime } from "../../core/host-capabilities.ts";
import type { CapabilityNeed, CapabilityStatus, HostCapabilitiesReport, ProvisioningPlan } from "../../core/host-capabilities.ts";
import { provisionedProbe, tryLoadManifest } from "../../provisioning/plan.ts";
import type { Command, CommandResult } from "../types.ts";

/** Komunikat opisujący poprawną składnię wywołania polecenia host. */
const USAGE = "Użycie: /host [raport | plan]";

/** Etykiety stopni potrzeby zdolności prezentowane w raporcie. */
const NEED_LABELS: Readonly<Record<CapabilityNeed, string>> = { required: "wymagane", recommended: "zalecane", optional: "opcjonalne" };

/**
 * Zależności polecenia umożliwiające podmianę wykrywania w testach.
 *
 * Pole `detect` zwraca raport zdolności hosta oraz identyfikatory komponentów dostępnych w manifeście
 * provisioningu; brak identyfikatorów oznacza brak dostępnego manifestu.
 */
interface HostCommandDeps {
  detect: () => Promise<{ report: HostCapabilitiesReport; componentIds: readonly string[] | undefined }>;
}

/**
 * Domyślne wykrywanie: odczytuje manifest provisioningu, jeżeli jest skonfigurowany, i wykonuje pełne
 * wykrywanie zdolności z uwzględnieniem składu komponentów.
 *
 * @returns Raport zdolności hosta oraz identyfikatory komponentów manifestu.
 */
async function detectHost(): Promise<{ report: HostCapabilitiesReport; componentIds: readonly string[] | undefined }> {
  const loaded = await tryLoadManifest();
  const report = await probeHostRuntime(loaded !== null ? { isProvisioned: provisionedProbe(loaded.manifest, loaded.config) } : {});
  return { report, componentIds: loaded?.manifest.components.map((component) => component.id) };
}

/**
 * Buduje jednowierszowy opis stanu zdolności.
 *
 * @param status Stan zdolności.
 * @returns Wiersz opisu z nazwą, stanem, szczegółami i stopniem potrzeby.
 */
function statusLine(status: CapabilityStatus): string {
  const need = NEED_LABELS[status.need ?? "recommended"];
  if (status.available) {
    const details = [status.path, status.version].filter((item): item is string => item !== undefined && item.length > 0).join(" · ");
    return "- " + status.capability + ": dostępny" + (details.length > 0 ? " (" + details + ")" : "") + " [" + need + "]";
  }
  const reason = status.reason ?? "brak";
  return "- " + status.capability + ": " + reason + (status.purpose !== undefined ? " — " + status.purpose : "") + " [" + need + "]";
}

/**
 * Buduje tekst raportu zdolności hosta wraz z liczbą braków.
 *
 * @param report Raport zdolności hosta.
 * @returns Wielowierszowy tekst raportu.
 */
function reportText(report: HostCapabilitiesReport): string {
  const header = "Zdolności hosta (" + report.platform + " " + report.arch + ", menedżer pakietów: " + (report.packageManager ?? "nie wykryto") + "):";
  const missing = missingCapabilities(report);
  const summary = missing.length === 0 ? "Braków wymaganych i zalecanych: brak." : "Braki wymagane i zalecane: " + String(missing.length) + ". Plan: /host plan.";
  return [header, ...report.capabilities.map(statusLine), summary].join("\n");
}

/**
 * Buduje tekst planu provisioningu.
 *
 * @param plan Plan provisioningu.
 * @param manifestKnown Wartość prawdziwa, gdy manifest provisioningu był dostępny przy budowie planu.
 * @returns Wielowierszowy tekst planu.
 */
function planText(plan: ProvisioningPlan, manifestKnown: boolean): string {
  if (plan.complete) return "Plan provisioningu: host spełnia wymagania, nie ma czynności do wykonania.";
  const lines = ["Plan provisioningu (" + plan.platform + " " + plan.arch + "):"];
  if (plan.components.length > 0) lines.push("- komponenty dociągane przez provisioning: " + plan.components.join(", "));
  for (const group of plan.systemPackages) lines.push("- pakiety systemowe do instalacji przez operatora (" + group.manager + "): " + group.command);
  if (plan.manual.length > 0) lines.push("- czynności ręczne: " + plan.manual.join(", "));
  for (const step of plan.steps.filter((item) => item.action === "manual")) lines.push("  " + step.capability + ": " + step.reason);
  if (!manifestKnown) lines.push("Manifest komponentów nie jest skonfigurowany (DANACO_PROVISIONING_MANIFEST_*): plan zakłada dostępność komponentów.");
  return lines.join("\n");
}

/**
 * Wykonuje polecenie host dla przekazanego argumentu.
 *
 * @param args Argument polecenia: pusty albo `raport` dla raportu, `plan` dla planu provisioningu.
 * @param deps Zależności wykrywania; domyślnie wykrywanie hosta lokalnego.
 * @returns Wynik polecenia z tekstem raportu, planu albo komunikatem o składni.
 */
async function runHost(args: string, deps: HostCommandDeps = { detect: detectHost }): Promise<CommandResult> {
  const action = args.trim().toLowerCase();
  if (action !== "" && action !== "raport" && action !== "plan") return { text: USAGE };
  const { report, componentIds } = await deps.detect();
  if (action === "plan") return { text: planText(planProvisioning(report, componentIds !== undefined ? { componentIds } : {}), componentIds !== undefined) };
  return { text: reportText(report) };
}

/** Polecenie przedstawiające zdolności hosta: programy, komponenty natywne, braki i plan provisioningu. */
const host: Command = {
  name: "host",
  aliases: [],
  description: "Pokazuje zdolności hosta (OpenSSH, GnuPG, magazyn sekretów, QEMU, kontenery, komponenty natywne), braki i plan provisioningu.",
  argumentHint: "[raport | plan]",
  kind: "local",
  run: (args) => runHost(args),
};

/**
 * Zwraca zestaw wbudowanych poleceń diagnostyki hosta.
 *
 * @returns Lista definicji poleceń zawierająca polecenie host.
 */
function hostCommands(): Command[] {
  return [host];
}

export { hostCommands, planText, reportText, runHost };
export type { HostCommandDeps };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
