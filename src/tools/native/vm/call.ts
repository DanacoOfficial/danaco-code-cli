// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: przygotowanie i rozsyłanie wywołań operacji maszyn wirtualnych.
// Odpowiedzialność: moduł definiuje strukturę wywołania narzędzia puli, dostarcza odczyt pól wejścia
// z walidacją, wyznacza ścieżki hosta po kontroli strażnicy, ustala sesję maszyny i profil sandboxa,
// buduje żądanie niezależne od formy oraz przekazuje je backendowi wybranej formy.
// Zależności: moduł korzysta z typu ToolError i ToolContext rdzenia narzędzi oraz z typów backendów,
// wyboru formy, nazw pul, żądań i ustawień tego pakietu.

import { ToolError } from "../core/index.ts";
import type { ToolContext } from "../core/index.ts";
import type { VmBackends, VmForm, VmResult } from "./backend.ts";
import type { FormChoice } from "./forms.ts";
import type { Operation, Pool } from "./names.ts";
import type { VmOperation, VmRequest } from "./requests.ts";
import type { VmSettings } from "./settings.ts";

/** Nieskonkretyzowane wejście narzędzia: mapa nazw pól na wartości o nieznanym typie. */
type Input = Record<string, unknown>;

/** Wywołanie narzędzia puli przed wyborem formy: pula, operacja, wejście po walidacji schematu, backendy i sesja maszyny. */
interface CallBase {
  pool: Pool;
  operation: Operation;
  tool: string;
  input: Input;
  context: ToolContext;
  settings: VmSettings;
  vmSession: string;
  backends: VmBackends;
}

/** Wywołanie narzędzia puli po wyborze formy: rozszerza wywołanie bazowe o wybraną formę oraz jej uzasadnienie. */
interface Call extends CallBase {
  form: VmForm;
  choice: FormChoice;
}

/** Nazwa zmiennej środowiskowej zawierającej identyfikator sesji Code CLI. */
const SESSION_VARIABLE = "DANACO_CODE_CLI_SESSION_ID";
/** Maksymalna długość komunikatu postępu przekazywanego do notatki zadania. */
const NOTE_CHARS = 200;

/**
 * Tworzy błąd nieprawidłowego argumentu.
 *
 * @param message Treść komunikatu błędu.
 * @param hint Opcjonalna wskazówka naprawcza.
 * @returns Instancja błędu o kodzie nieprawidłowego argumentu.
 */
function invalid(message: string, hint = ""): ToolError {
  return new ToolError("invalid_argument", message, hint);
}

/**
 * Odczytuje wartość tekstową pola wejścia.
 *
 * @param input Wejście narzędzia.
 * @param name Nazwa pola.
 * @returns Wartość tekstowa pola albo pusty tekst, gdy pole nie jest tekstem.
 */
function textOf(input: Input, name: string): string {
  const value = input[name];
  return typeof value === "string" ? value : "";
}

/**
 * Odczytuje wartość logiczną pola wejścia.
 *
 * @param input Wejście narzędzia.
 * @param name Nazwa pola.
 * @param fallback Wartość przyjmowana, gdy pole nie jest wartością logiczną.
 * @returns Wartość logiczna pola albo wartość domyślna.
 */
function flagOf(input: Input, name: string, fallback = false): boolean {
  const value = input[name];
  return typeof value === "boolean" ? value : fallback;
}

/**
 * Odczytuje wartość liczbową pola wejścia.
 *
 * @param input Wejście narzędzia.
 * @param name Nazwa pola.
 * @returns Wartość liczbowa pola albo wartość `null`, gdy pole nie jest liczbą.
 */
function numberOf(input: Input, name: string): number | null {
  const value = input[name];
  return typeof value === "number" ? value : null;
}

/**
 * Odczytuje listę wartości tekstowych pola wejścia.
 *
 * @param input Wejście narzędzia.
 * @param name Nazwa pola.
 * @returns Lista elementów tekstowych pola; elementy innych typów są pomijane.
 */
function listOf(input: Input, name: string): string[] {
  const value = input[name];
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

/** Wartość pola przekazywana maszynie: niepusta i bez wiodącego „-”, które w maszynie czytano by jako opcję. */
function requestValue(value: string, name: string): string {
  if (value.trim() === "") throw invalid("Pole " + name + " nie może być puste.");
  if (value.startsWith("-")) throw invalid("Pole " + name + ": wartość nie może zaczynać się od „-”.");
  return value;
}

/** Ścieżka hosta Code CLI po kontroli strażnicy: `read` dla źródła wysyłki, `write` dla celu zapisu. */
function serverPath(context: ToolContext, operation: "read" | "write", value: string, name: string): string {
  return context.guard.check(operation, requestValue(value, name), context.cwd);
}

/** Sesja maszyny: pole `vm_session`, a bez niego początek identyfikatora sesji Code CLI. */
function vmSessionOf(input: Input, context: ToolContext, settings: VmSettings): string {
  const given = textOf(input, "vm_session");
  if (given !== "") return requestValue(given, "vm_session");
  const session = (context.env[SESSION_VARIABLE] ?? "").trim() || context.session.id;
  return session.slice(0, settings.numbers.SESSION_CHARS);
}

/** Profil sandboxa wywołania w puli studia, składnik klucza stanu maszyny; w pozostałych pulach pusty. */
function profileOf(call: Pick<CallBase, "pool" | "input">): string {
  return call.pool === "design-studio" ? textOf(call.input, "profile") : "";
}

/**
 * Buduje żądanie niezależne od formy na podstawie wywołania, operacji i limitu czasu.
 *
 * @param call Wywołanie narzędzia po wyborze formy.
 * @param operation Operacja maszyny wirtualnej do wykonania.
 * @param timeoutS Limit czasu operacji w sekundach.
 * @returns Żądanie gotowe do przekazania backendowi formy.
 */
function requestOf(call: Call, operation: VmOperation, timeoutS: number): VmRequest {
  return { environment: call.pool, vmSession: call.vmSession, profile: profileOf(call), timeoutS, operation };
}

/** Przekazuje żądanie backendowi formy wywołania; komunikaty postępu trafiają do notatki zadania. */
function dispatch(call: Call, operation: VmOperation, timeoutS: number, onOutput?: (line: string) => void): Promise<VmResult> {
  return call.backends[call.form].execute({
    request: requestOf(call, operation, timeoutS),
    context: call.context,
    settings: call.settings,
    progress: (text) => call.context.emit(text.slice(0, NOTE_CHARS)),
    ...(onOutput === undefined ? {} : { output: onOutput }),
  });
}

export { SESSION_VARIABLE, NOTE_CHARS, invalid, textOf, flagOf, numberOf, listOf, requestValue, serverPath, vmSessionOf, profileOf, requestOf, dispatch };
export type { CallBase, Call, Input };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
