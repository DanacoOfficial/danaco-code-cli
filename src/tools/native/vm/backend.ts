// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: kontrakt backendów form maszyn wirtualnych oraz ich rozwiązywanie.
// Odpowiedzialność: moduł definiuje formy wykonania (lokalną i chmurową), interfejs backendu formy
// wraz z opisem jego dostępności oraz typem wyniku wykonania, a także rozwiązuje zestaw backendów
// z kontekstu narzędzia lub tworzy backendy wbudowane i scala wyjście wyniku.
// Zależności: moduł korzysta z funkcji cleanOutput i typu ToolError oraz ToolContext rdzenia
// narzędzi, z wbudowanych backendów form lokalnej i chmurowej oraz z typów Pool, VmRequest i VmSettings.

import { cleanOutput, ToolError } from "../core/index.ts";
import type { ToolContext } from "../core/index.ts";
import { createCloudBackend } from "./cloud/backend.ts";
import { createLocalBackend } from "./local/backend.ts";
import type { Pool } from "./names.ts";
import type { VmRequest } from "./requests.ts";
import type { VmSettings } from "./settings.ts";

/** Formy wykonania maszyny wirtualnej: lokalna oraz chmurowa. */
const FORMS = ["local", "cloud"] as const;
/** Forma wykonania maszyny wirtualnej. */
type VmForm = (typeof FORMS)[number];

/** Nazwa usługi kontekstu, pod którą rejestrowany jest zestaw backendów form. */
const BACKENDS_SERVICE = "vm_backends";

/** Opis dostępności formy dla wskazanej puli: forma, pula, gotowość, powody niedostępności oraz szczegóły. */
interface FormCapability {
  form: VmForm;
  environment: Pool;
  available: boolean;
  reasons: string[];
  details: Record<string, string>;
}

/** `stdout`: dokument JSON pola `wynik` ramki `koniec` albo wyjście polecenia; `stderr`: ostrzeżenia i błędy. */
interface VmResult {
  code: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  durationMs: number;
}

/** Wywołanie backendu: żądanie, kontekst narzędzia, ustawienia, kanał postępu oraz opcjonalny kanał wyjścia wierszowego. */
interface BackendCall {
  request: VmRequest;
  context: ToolContext;
  settings: VmSettings;
  progress(text: string): void;
  output?(line: string): void;
}

/** Backend formy: deklaruje swoją formę, bada dostępność dla puli oraz wykonuje żądanie. */
interface VmBackend {
  readonly form: VmForm;
  capability(environment: Pool, context: ToolContext, settings: VmSettings): Promise<FormCapability>;
  execute(call: BackendCall): Promise<VmResult>;
}

/** Zestaw backendów indeksowany formą wykonania. */
type VmBackends = Readonly<Record<VmForm, VmBackend>>;

/**
 * Sprawdza, czy wartość jest nazwą formy wykonania.
 *
 * @param value Wartość do sprawdzenia.
 * @returns Prawda, gdy wartość jest tekstem należącym do zbioru form.
 */
function isForm(value: unknown): value is VmForm {
  return typeof value === "string" && (FORMS as readonly string[]).includes(value);
}

/**
 * Zwraca formę przeciwną do podanej.
 *
 * @param form Forma wyjściowa.
 * @returns Forma chmurowa dla lokalnej oraz lokalna dla chmurowej.
 */
function otherForm(form: VmForm): VmForm {
  return form === "local" ? "cloud" : "local";
}

/**
 * Tworzy zestaw backendów wbudowanych dla obu form.
 *
 * @returns Zestaw z backendem lokalnym oraz chmurowym.
 */
function createBackends(): VmBackends {
  return { local: createLocalBackend(), cloud: createCloudBackend() };
}

/**
 * Rozwiązuje zestaw backendów z kontekstu narzędzia, a wobec jego braku tworzy backendy wbudowane.
 *
 * @param context Kontekst narzędzia udostępniający usługi.
 * @returns Zestaw backendów zarejestrowany w kontekście albo zestaw wbudowany.
 * @throws ToolError, gdy odczyt usługi zakończy się błędem innym niż brak usługi.
 */
function resolveBackends(context: ToolContext): VmBackends {
  try {
    return context.service<VmBackends>(BACKENDS_SERVICE);
  } catch (error) {
    if (error instanceof ToolError && error.code === "service_missing") return createBackends();
    throw error;
  }
}

/**
 * Scala standardowe wyjście i standardowe wyjście błędów wyniku w jeden tekst.
 *
 * @param result Wynik wykonania maszyny wirtualnej.
 * @returns Oczyszczone i złączone wiersze obu strumieni; człony puste są pomijane.
 */
function mergedOutput(result: VmResult): string {
  const parts = [result.stdout, result.stderr].map((part) => cleanOutput(part).trim()).filter((part) => part !== "");
  return parts.join("\n");
}

export { FORMS, BACKENDS_SERVICE, isForm, otherForm, createBackends, resolveBackends, mergedOutput };
export type { VmForm, FormCapability, VmResult, BackendCall, VmBackend, VmBackends };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
