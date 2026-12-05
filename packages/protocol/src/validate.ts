// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/protocol/src/validate.ts
// Responsibility:   Walidacja komunikatów kontraktu desktop–silnik względem schematu: sprawdza typ, stałą, wymagane pola, elementy tablic i minimalną długość, rozpoznaje rodzaj komunikatu i parsuje wiersz NDJSON.
// Dependencies:     moduł generated/messages.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { MESSAGE_KINDS, SCHEMA_DEFINITIONS } from "./generated/messages.ts";
import type { ContractMessage, MessageByKind, MessageKind } from "./generated/messages.ts";

/** Obsługiwany podzbiór JSON Schema używany przez kontrakt. */
interface SchemaNode {
  readonly type?: string;
  readonly const?: unknown;
  readonly enum?: readonly unknown[];
  readonly required?: readonly string[];
  readonly properties?: Readonly<Record<string, SchemaNode>>;
  readonly items?: SchemaNode;
  readonly minLength?: number;
}

/** Wynik walidacji: poprawny albo lista błędów ze ścieżkami pól. */
type ValidationResult = { valid: true } | { valid: false; errors: string[] };

/** Wynik parsowania wiersza: komunikat z rodzajem albo opis błędu. */
type ParseResult = { ok: true; kind: MessageKind; message: ContractMessage } | { ok: false; error: string };

/**
 * Zwraca nazwę typu JSON wartości (rozróżnia `null` i tablicę).
 *
 * @param value Sprawdzana wartość.
 * @returns Nazwa typu: `null`, `array`, `object`, `string`, `number`, `boolean` albo inna.
 */
function jsonType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

/**
 * Sprawdza wartość względem fragmentu schematu i dopisuje błędy.
 *
 * @param node Fragment schematu.
 * @param value Sprawdzana wartość.
 * @param path Ścieżka pola w komunikacie (do opisu błędu).
 * @param errors Lista błędów uzupełniana w trakcie sprawdzania.
 */
function check(node: SchemaNode, value: unknown, path: string, errors: string[]): void {
  if (node.const !== undefined && value !== node.const) {
    errors.push(`${path}: oczekiwano stałej ${JSON.stringify(node.const)}, otrzymano ${JSON.stringify(value)}`);
    return;
  }
  if (node.enum !== undefined && !node.enum.includes(value)) {
    errors.push(`${path}: wartość spoza wykazu ${JSON.stringify(node.enum)}`);
    return;
  }
  if (node.type !== undefined) {
    const actual = jsonType(value);
    const matches = node.type === "integer" ? actual === "number" && Number.isInteger(value) : actual === node.type;
    if (!matches) {
      errors.push(`${path}: oczekiwano typu ${node.type}, otrzymano ${actual}`);
      return;
    }
  }
  if (typeof value === "string" && node.minLength !== undefined && value.length < node.minLength) {
    errors.push(`${path}: tekst krótszy niż ${node.minLength} znaków`);
  }
  if (Array.isArray(value) && node.items !== undefined) {
    value.forEach((item, index) => check(node.items as SchemaNode, item, `${path}[${index}]`, errors));
  }
  if (node.type === "object" && value !== null && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    for (const key of node.required ?? []) {
      if (!(key in record)) errors.push(`${path}.${key}: brak wymaganego pola`);
    }
    for (const [key, child] of Object.entries(node.properties ?? {})) {
      if (key in record) check(child, record[key], `${path}.${key}`, errors);
    }
  }
}

/**
 * Sprawdza komunikat względem definicji wskazanego rodzaju.
 *
 * @param kind Rodzaj komunikatu kontraktu.
 * @param value Sprawdzana wartość.
 * @returns Wynik walidacji z listą błędów, gdy komunikat jest niepoprawny.
 */
function validateMessage(kind: MessageKind, value: unknown): ValidationResult {
  const errors: string[] = [];
  check(SCHEMA_DEFINITIONS[kind] as SchemaNode, value, "$", errors);
  return errors.length === 0 ? { valid: true } : { valid: false, errors };
}

/**
 * Rozpoznaje rodzaj komunikatu: zwraca pierwszy rodzaj, względem którego wartość jest poprawna.
 *
 * @param value Sprawdzana wartość.
 * @returns Rodzaj komunikatu albo `undefined`, gdy wartość nie pasuje do żadnego rodzaju.
 */
function classifyMessage(value: unknown): MessageKind | undefined {
  return MESSAGE_KINDS.find((kind) => validateMessage(kind, value).valid);
}

/**
 * Sprawdza, czy wartość jest komunikatem wskazanego rodzaju (zawężenie typu).
 *
 * @param kind Rodzaj komunikatu.
 * @param value Sprawdzana wartość.
 * @returns Prawda, gdy wartość jest poprawnym komunikatem tego rodzaju.
 */
function isMessage<K extends MessageKind>(kind: K, value: unknown): value is MessageByKind[K] {
  return validateMessage(kind, value).valid;
}

/**
 * Parsuje jeden wiersz NDJSON do komunikatu kontraktu.
 *
 * @param line Wiersz tekstu (bez znaku nowego wiersza).
 * @returns Komunikat z rodzajem albo opis błędu: wiersz pusty, niepoprawny JSON albo komunikat spoza kontraktu.
 */
function parseLine(line: string): ParseResult {
  const text = line.trim();
  if (text === "") return { ok: false, error: "pusty wiersz" };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (failure) {
    return { ok: false, error: `niepoprawny JSON: ${failure instanceof Error ? failure.message : String(failure)}` };
  }
  const kind = classifyMessage(value);
  if (kind === undefined) return { ok: false, error: "komunikat nie należy do kontraktu" };
  return { ok: true, kind, message: value as ContractMessage };
}

/**
 * Serializuje komunikat kontraktu do wiersza NDJSON zakończonego znakiem nowego wiersza, po sprawdzeniu zgodności z kontraktem.
 *
 * @param kind Rodzaj komunikatu.
 * @param message Komunikat do wysłania.
 * @returns Wiersz tekstu.
 * @throws Error Gdy komunikat nie jest zgodny z kontraktem.
 */
function serializeMessage<K extends MessageKind>(kind: K, message: MessageByKind[K]): string {
  const result = validateMessage(kind, message);
  if (!result.valid) throw new Error(`Komunikat ${kind} niezgodny z kontraktem: ${result.errors.join("; ")}`);
  return `${JSON.stringify(message)}\n`;
}

export { classifyMessage, isMessage, parseLine, serializeMessage, validateMessage };
export type { ParseResult, ValidationResult };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
