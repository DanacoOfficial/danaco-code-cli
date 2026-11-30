// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: wybór formy wykonania oraz rejestr sesji maszyn wirtualnych.
// Odpowiedzialność: moduł prowadzi rejestr sesji maszyn uruchomionych w ramach sesji Code CLI,
// wyznacza formę sesji, ustala formę wywołania na podstawie pola wejścia, rejestru i wartości domyślnej,
// bada dostępność form oraz składa wyniki dotyczące dostępności i odmowy wykonania.
// Zależności: moduł korzysta z typów schematu i kontekstu oraz wyniku rdzenia narzędzi, ze zbioru form
// i funkcji rozpoznawania oraz zmiany formy, z odczytu pól wejścia, z typów wywołania, ze zbioru pul oraz
// typu puli, z typu ustawień oraz z nazwy obszaru sesji i klucza stanu.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { JsonSchemaProperty, ToolContext, ToolResult } from "../core/index.ts";
import { FORMS, isForm, otherForm } from "./backend.ts";
import type { FormCapability, VmBackends, VmForm } from "./backend.ts";
import { invalid, profileOf, textOf } from "./call.ts";
import type { Call, CallBase } from "./call.ts";
import { POOLS } from "./names.ts";
import type { Pool } from "./names.ts";
import type { VmSettings } from "./settings.ts";
import { AREA, machineKey } from "./state.ts";

/** Źródło wyboru formy: pole wejścia, rejestr sesji albo wartość domyślna. */
type FormSource = "input" | "session" | "default";

/** Forma wywołania i jej źródło; `capability` zostaje, gdy wybór `auto` już ją sprawdził. */
interface FormChoice {
  form: VmForm;
  source: FormSource;
  capability?: FormCapability;
}

/** Wpis rejestru sesji: maszyna uruchomiona w ramach sesji Code CLI oraz forma, w której wystartowała. */
interface SessionRecord {
  form: VmForm;
  pool: Pool;
  vmSession: string;
  profile: string;
  startedAt: number;
}

/** Rejestr sesji indeksowany kluczem wpisu. */
type SessionRegistry = Record<string, SessionRecord>;
type RegistryAccess = Pick<CallBase, "context" | "settings">;

/** Opis źródeł wyboru formy w postaci tekstowej na potrzeby komunikatów wyniku. */
const SOURCE_TEXT: Readonly<Record<FormSource, string>> = { input: "pole form", session: "rejestr sesji", default: "wartość domyślna" };

/** Definicja pola schematu `form` narzędzi pul wraz z jego opisem oraz zbiorem dozwolonych wartości. */
const FORM_FIELD: JsonSchemaProperty = {
  type: "string",
  enum: [...FORMS],
  description:
    "Forma pracy: local (maszyna budowana z wzorca na hoście Code CLI z jego zasobów) albo cloud (gotowa maszyna w chmurze maszyn wirtualnych). Domyślnie forma trwającej sesji maszyny z rejestru sesji, a bez niej wartość DANACO_TOOLS_VM_FORM_DEFAULT (auto: local, gdy host obsłuży środowisko, inaczej cloud).",
};

function isSessionRecord(value: unknown): value is SessionRecord {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Record<string, unknown>;
  const pool = (POOLS as readonly unknown[]).includes(item["pool"]);
  return isForm(item["form"]) && pool && typeof item["vmSession"] === "string" && typeof item["profile"] === "string" && typeof item["startedAt"] === "number";
}

/**
 * Odczytuje rejestr sesji z pliku w obszarze sesji, pomijając wpisy o nieprawidłowej strukturze.
 *
 * @param access Dostęp do kontekstu oraz ustawień, wyznaczający plik rejestru.
 * @returns Rejestr sesji; pusty rejestr przy braku pliku, błędzie odczytu lub niepoprawnej treści.
 */
function readRegistry(access: RegistryAccess): SessionRegistry {
  try {
    const data: unknown = JSON.parse(readFileSync(join(access.context.session.area(AREA), access.settings.sessionsFile), "utf8"));
    if (typeof data !== "object" || data === null || Array.isArray(data)) return {};
    return Object.fromEntries(Object.entries(data).filter(([, item]) => isSessionRecord(item))) as SessionRegistry;
  } catch {
    return {};
  }
}

function writeRegistry(access: RegistryAccess, registry: SessionRegistry): void {
  access.context.session.write(AREA + "/" + access.settings.sessionsFile, JSON.stringify(registry));
}

/** Klucz wpisu jak w stanie maszyn: w puli studia bez profilu wskazuje jedyny wpis sesji. */
function registryKey(registry: SessionRegistry, pool: Pool, vmSession: string, profile: string): string {
  if (pool !== "design-studio" || profile !== "") return machineKey(pool, vmSession, profile);
  const keys = Object.keys(registry).filter((key) => registry[key]?.pool === pool && registry[key]?.vmSession === vmSession);
  return keys.length === 1 && keys[0] !== undefined ? keys[0] : machineKey(pool, vmSession);
}

/** Forma sesji maszyny zapisana w rejestrze albo `undefined`, gdy rejestr jej nie zna. */
function sessionForm(access: RegistryAccess, pool: Pool, vmSession: string, profile: string): VmForm | undefined {
  const registry = readRegistry(access);
  return registry[registryKey(registry, pool, vmSession, profile)]?.form;
}

/** Formy wpisów rejestru wywołania w kolejności `FORMS`: wpis maszyny, a w puli studia bez profilu wszystkie sandboxy sesji. */
function sessionForms(access: RegistryAccess, pool: Pool, vmSession: string, profile: string): VmForm[] {
  const registry = readRegistry(access);
  if (pool !== "design-studio" || profile !== "") {
    const form = registry[machineKey(pool, vmSession, profile)]?.form;
    return form === undefined ? [] : [form];
  }
  const found = new Set(Object.values(registry).filter((entry) => entry.pool === pool && entry.vmSession === vmSession).map((entry) => entry.form));
  return FORMS.filter((form) => found.has(form));
}

/** Zapis udanego startu; nowy start tej samej maszyny w innej formie zastępuje wpis. */
function recordSession(call: Call): void {
  const registry = readRegistry(call);
  const profile = profileOf(call);
  registry[machineKey(call.pool, call.vmSession, profile)] = { form: call.form, pool: call.pool, vmSession: call.vmSession, profile, startedAt: call.context.clock.now() };
  writeRegistry(call, registry);
}

/** Usuwa wpis po zatrzymaniu; zwraca `false`, gdy maszyna tej nazwy należy do drugiej formy i jej stanu nie wolno usuwać. */
function releaseSession(call: Call): boolean {
  const registry = readRegistry(call);
  const key = registryKey(registry, call.pool, call.vmSession, profileOf(call));
  const entry = registry[key];
  if (entry === undefined) return true;
  if (entry.form !== call.form) return false;
  delete registry[key];
  writeRegistry(call, registry);
  return true;
}

/** Przenosi wpis sandboxa studia pod klucz nowego profilu po zmianie profilu. */
function moveSession(call: Call, next: string): void {
  const registry = readRegistry(call);
  const key = registryKey(registry, call.pool, call.vmSession, profileOf(call));
  const entry = registry[key];
  if (entry === undefined) return;
  delete registry[key];
  registry[machineKey(call.pool, call.vmSession, next)] = { ...entry, profile: next };
  writeRegistry(call, registry);
}

/** Zdolność formy dla środowiska; wyjątek backendu jest powodem niedostępności. */
async function probeForm(backends: VmBackends, form: VmForm, environment: Pool, context: ToolContext, settings: VmSettings): Promise<FormCapability> {
  try {
    return await backends[form].capability(environment, context, settings);
  } catch (error) {
    return { form, environment, available: false, reasons: [error instanceof Error ? error.message : String(error)], details: {} };
  }
}

function probe(base: CallBase, form: VmForm): Promise<FormCapability> {
  return probeForm(base.backends, form, base.pool, base.context, base.settings);
}

/** Stan obu form dla środowiska w kolejności `FORMS`. */
function environmentForms(backends: VmBackends, environment: Pool, context: ToolContext, settings: VmSettings): Promise<FormCapability[]> {
  return Promise.all(FORMS.map((form) => probeForm(backends, form, environment, context, settings)));
}

/** Pole `form`, potem forma sesji z rejestru, potem wartość domyślna; `auto` wybiera local, gdy host obsłuży środowisko. */
async function chooseForm(base: CallBase): Promise<FormChoice> {
  const requested = textOf(base.input, "form");
  if (requested !== "") {
    if (!isForm(requested)) throw invalid("Pole form przyjmuje: " + FORMS.join(", ") + ".");
    return { form: requested, source: "input" };
  }
  const registered = sessionForms(base, base.pool, base.vmSession, profileOf(base));
  const [single] = registered;
  if (registered.length === 1 && single !== undefined) return { form: single, source: "session" };
  // Info nie działa na maszynie i nie ma pola profile, więc przy sandboxach w obu formach podaje formę domyślną.
  if (registered.length > 1 && base.operation !== "info") {
    throw invalid("Sesja maszyny " + base.pool + "/" + base.vmSession + " ma sandboxy w obu formach pracy (" + registered.join(", ") + ").", "Podaj pole form (" + FORMS.join(" albo ") + ") albo profile wskazujący sandbox.");
  }
  if (isForm(base.settings.formDefault)) return { form: base.settings.formDefault, source: "default" };
  const local = await probe(base, "local");
  return local.available ? { form: "local", source: "default", capability: local } : { form: "cloud", source: "default" };
}

function reasonsOf(capability: FormCapability): string[] {
  return capability.reasons.length > 0 ? capability.reasons : ["backend nie podał powodu"];
}

/**
 * Składa tekstowy opis dostępności formy.
 *
 * @param capability Opis dostępności formy.
 * @returns Wiersz informujący o niedostępności wraz z powodami albo o dostępności wraz ze szczegółami.
 */
function capabilityText(capability: FormCapability): string {
  if (!capability.available) return capability.form + " niedostępna: " + reasonsOf(capability).join("; ");
  const details = Object.entries(capability.details).map(([key, value]) => key + " " + value);
  return capability.form + " dostępna" + (details.length === 0 ? "" : " (" + details.join(", ") + ")");
}

/** Dane stanu formy; `environment` rozróżnia wpisy wykazu VmCatalog, który podaje formy kilku środowisk naraz. */
function capabilityData(capability: FormCapability): Record<string, unknown> {
  return { form: capability.form, environment: capability.environment, available: capability.available, reasons: capability.reasons, details: capability.details };
}

/** Wynik formy niedostępnej: powody, stan drugiej formy i kod niedostępności; backend nie wykonuje operacji. */
function unavailableResult(call: Call, missing: FormCapability, other: FormCapability): ToolResult {
  const lines = ["forma " + missing.form + " niedostępna dla puli " + call.pool + " (" + SOURCE_TEXT[call.choice.source] + "):", ...reasonsOf(missing).map((reason) => "- " + reason)];
  if (other.available) lines.push("forma " + other.form + " dostępna: wywołaj " + call.tool + " ponownie z form=\"" + other.form + "\"");
  else lines.push("forma " + other.form + " również niedostępna:", ...reasonsOf(other).map((reason) => "- " + reason));
  const code = call.settings.numbers.UNAVAILABLE_CODE;
  return { text: lines.join("\n"), isError: true, exitCode: code, data: { exit_code: code, ...capabilityData(missing), other: capabilityData(other) } };
}

/** Odmowa wykonania, gdy forma wywołania nie obsłuży środowiska na tym hoście; `null`, gdy forma jest dostępna. */
async function formRefusal(call: Call): Promise<ToolResult | null> {
  const chosen = call.choice.capability ?? (await probe(call, call.form));
  if (chosen.available) return null;
  return unavailableResult(call, chosen, await probe(call, otherForm(call.form)));
}

/** Stan obu form w wyniku `Vm<Pula>Info`: wiersz form i forma wywołania ze źródłem wyboru. */
async function formsReport(call: Call): Promise<{ text: string; data: Record<string, unknown> }> {
  const capabilities = await Promise.all(FORMS.map((form) => (call.choice.capability?.form === form ? call.choice.capability : probe(call, form))));
  const text = "formy pracy: " + capabilities.map(capabilityText).join("; ") + "\nforma wywołania: " + call.form + " (" + SOURCE_TEXT[call.choice.source] + ")";
  return { text, data: { form: call.form, form_source: call.choice.source, forms: capabilities.map(capabilityData) } };
}

export {
  FORM_FIELD, SOURCE_TEXT, readRegistry, sessionForm, recordSession, releaseSession, moveSession, probeForm, environmentForms, chooseForm, capabilityText, capabilityData,
  unavailableResult, formRefusal, formsReport,
};
export type { FormSource, FormChoice, SessionRecord, SessionRegistry };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
