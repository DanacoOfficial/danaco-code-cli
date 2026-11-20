// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: native-calls (sektor uprawnień Danaco Code).
// Odpowiedzialność: moduł ustala fakty wywołania narzędzia natywnego istotne dla bramki uprawnień,
//   obejmujące wybrane polecenie, rodzaj skutku ubocznego, znacznik operacji Operatora oraz
//   informację o samodzielnej prośbie narzędzia o zgodę, a także rozpoznaje cele operacji Operatora
//   i ustala powód odmowy poleceń konsolowych.
// Zależności: moduł korzysta z funkcji rejectOperatorConsole i selectedCommand oraz z typu definicji
//   narzędzia natywnego rdzenia narzędzi, a także z typu rodzaju skutku ubocznego modułu types.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { rejectOperatorConsole, selectedCommand } from "../tools/native/core/index.ts";
import type { ToolDefinition as NativeDefinition } from "../tools/native/core/index.ts";
import type { SideEffectKind } from "./types.ts";

/**
 * Fakty wywołania narzędzia natywnego istotne dla bramki uprawnień. Pole `tool` zawiera nazwę
 * narzędzia, pole `command` wybrane polecenie albo wartość null, pole `sideEffects` rodzaj skutku
 * ubocznego, pole `operator` znacznik operacji Operatora, a pole `asksInWork` informację, czy
 * narzędzie samodzielnie prosi o zgodę przed skutkiem polecenia już jako zadanie w tle.
 */
interface NativeCallFacts {
  tool: string;
  command: string | null;
  sideEffects: SideEffectKind;
  operator: boolean;
  /** Narzędzie samo prosi o zgodę przed skutkiem tego polecenia, już jako zadanie w tle. */
  asksInWork: boolean;
}

const EVERY_COMMAND = "*";

/**
 * Mapa wywołań, które samodzielnie proszą bramkę o zgodę przed wystąpieniem skutku ubocznego. Każdy
 * wpis wymaga potwierdzenia w kodzie danego narzędzia; wartość „*” obejmuje każde polecenie.
 */
const ASKS_IN_WORK: Readonly<Record<string, readonly string[]>> = {
  Bash: [EVERY_COMMAND],
  PowerShell: [EVERY_COMMAND],
  ProgramsRun: [EVERY_COMMAND],
  Fetch: [EVERY_COMMAND],
  SearchWeb: [EVERY_COMMAND],
  AgentStart: [EVERY_COMMAND],
  AgentSend: [EVERY_COMMAND],
  AgentStop: [EVERY_COMMAND],
  Write: [EVERY_COMMAND],
  Edit: ["edit", "apply"],
  NotebookEdit: ["replace", "insert", "delete", "move", "copy", "clear_outputs", "normalize", "ops", "apply"],
  Delete: ["apply", "restore"],
};

/** Przedrostek celu wskazujący operację kierowaną do Operatora. */
const OPERATOR_TARGET_PREFIX = "operator:";
const COMMAND_FIELD = "command";

function asksInWork(tool: string, command: string | null): boolean {
  const listed = Object.hasOwn(ASKS_IN_WORK, tool) ? ASKS_IN_WORK[tool] : undefined;
  if (listed === undefined) return false;
  return listed.includes(EVERY_COMMAND) || (command !== null && listed.includes(command));
}

function inputRecord(input: unknown): Record<string, unknown> {
  return typeof input === "object" && input !== null && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
}

/**
 * Ustala fakty wywołania narzędzia natywnego na podstawie jego definicji i wejścia, wyznaczając
 * wybrane polecenie, rodzaj skutku ubocznego, znacznik operacji Operatora oraz informację o
 * samodzielnej prośbie o zgodę.
 *
 * @param definition Definicja narzędzia natywnego.
 * @param input Wejście wywołania narzędzia.
 * @returns Struktura faktów wywołania narzędzia.
 */
function nativeCallFacts(definition: NativeDefinition, input: unknown): NativeCallFacts {
  const command = selectedCommand(definition, inputRecord(input));
  const entries = definition.commands?.entries;
  const info = command !== null && entries !== undefined && Object.hasOwn(entries, command) ? entries[command] : undefined;
  return {
    tool: definition.name,
    command,
    sideEffects: info?.sideEffects ?? definition.sideEffects,
    operator: info?.operator ?? definition.operator ?? false,
    asksInWork: asksInWork(definition.name, command),
  };
}

/**
 * Sprawdza, czy podany cel odwołuje się do operacji kierowanej do Operatora.
 *
 * @param target Cel operacji albo wartość undefined.
 * @returns Wartość logiczna „prawda”, gdy cel wskazuje operację Operatora.
 */
function isOperatorTarget(target: string | undefined): boolean {
  return target !== undefined && target.startsWith(OPERATOR_TARGET_PREFIX);
}

/**
 * Ustala powód odmowy dla polecenia konsolowego programów Operatora, sprawdzając treść polecenia
 * oraz cel operacji.
 *
 * @param input Wejście wywołania narzędzia.
 * @param target Opcjonalny cel operacji.
 * @returns Komunikat powodu odmowy albo wartość undefined, gdy odmowa nie zachodzi.
 */
function operatorConsoleRefusal(input: unknown, target?: string): string | undefined {
  const record = inputRecord(input);
  const command = Object.hasOwn(record, COMMAND_FIELD) ? record[COMMAND_FIELD] : undefined;
  for (const text of [command, target]) {
    if (typeof text !== "string") continue;
    try {
      rejectOperatorConsole(text);
    } catch (failure) {
      return failure instanceof Error ? failure.message : String(failure);
    }
  }
  return undefined;
}

export { ASKS_IN_WORK, OPERATOR_TARGET_PREFIX, isOperatorTarget, nativeCallFacts, operatorConsoleRefusal };
export type { NativeCallFacts };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
