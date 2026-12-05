// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           tools/contracts/generate-protocol.ts
// Responsibility:   Generuje typy TypeScript i tablicę schematu pakietu protocol z kontraktu contracts/schemas/desktop-code-cli.schema.json oraz sprawdza świeżość pliku wygenerowanego.
// Dependencies:     node:fs, node:path; kontrakt contracts/schemas/desktop-code-cli.schema.json.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

/** To ścieżka kontraktu względem korzenia repozytorium. */
const SCHEMA_PATH = join("contracts", "schemas", "desktop-code-cli.schema.json");

/** To ścieżka pliku wygenerowanego względem korzenia repozytorium. */
const OUTPUT_PATH = join("packages", "protocol", "src", "generated", "messages.ts");

/** Fragment schematu: obsługiwany podzbiór JSON Schema (typ, stała, pola, elementy tablicy). */
interface SchemaNode {
  type?: string;
  const?: unknown;
  enum?: unknown[];
  required?: string[];
  properties?: Record<string, SchemaNode>;
  items?: SchemaNode;
  minLength?: number;
  description?: string;
}

/** To wczytany kontrakt. */
interface Contract {
  contract_version: string;
  code_cli_protocol_version: string;
  $defs: Record<string, SchemaNode>;
}

/**
 * Zamienia nazwę w postaci `snake_case` na `PascalCase`.
 *
 * @param name Nazwa definicji kontraktu.
 * @returns Nazwa typu TypeScript.
 */
function pascalCase(name: string): string {
  return name
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

/**
 * Tłumaczy fragment schematu na zapis typu TypeScript.
 *
 * @param node Fragment schematu.
 * @param indent Wcięcie bieżącego poziomu.
 * @returns Zapis typu.
 * @throws Error Gdy fragment używa konstrukcji spoza obsługiwanego podzbioru.
 */
function typeOf(node: SchemaNode, indent: string): string {
  if (node.const !== undefined) return JSON.stringify(node.const);
  if (node.enum !== undefined) return node.enum.map((value) => JSON.stringify(value)).join(" | ");
  switch (node.type) {
    case "string":
      return "string";
    case "number":
    case "integer":
      return "number";
    case "boolean":
      return "boolean";
    case "null":
      return "null";
    case "array":
      return node.items === undefined ? "unknown[]" : `${typeOf(node.items, indent)}[]`;
    case "object": {
      if (node.properties === undefined) return "Record<string, unknown>";
      const required = new Set(node.required ?? []);
      const inner = `${indent}  `;
      const lines = Object.entries(node.properties).map(([key, child]) => `${inner}${key}${required.has(key) ? "" : "?"}: ${typeOf(child, inner)};`);
      return `{\n${lines.join("\n")}\n${indent}}`;
    }
    default:
      throw new Error(`Nieobsługiwany fragment schematu: ${JSON.stringify(node)}`);
  }
}

/**
 * Składa treść pliku wygenerowanego z kontraktu.
 *
 * @param contract Wczytany kontrakt.
 * @returns Treść pliku TypeScript.
 */
function render(contract: Contract): string {
  const names = Object.keys(contract.$defs);
  const lines: string[] = [
    "// @generated przez tools/contracts/generate-protocol.ts z contracts/schemas/desktop-code-cli.schema.json; nie należy edytować ręcznie.",
    "// Zmianę wprowadza się w kontrakcie i uruchamia `bun tools/contracts/generate-protocol.ts --write`.",
    "",
    `/** Wersja kontraktu połączenia aplikacji desktop z Code CLI (Semantic Versioning). */`,
    `const CONTRACT_VERSION = ${JSON.stringify(contract.contract_version)};`,
    "",
    `/** Wersja protokołu wierszy JSON zgłaszana przez Code CLI w komunikacie gotowości. */`,
    `const CODE_CLI_PROTOCOL_VERSION = ${JSON.stringify(contract.code_cli_protocol_version)};`,
    "",
    "/** Rodzaje komunikatów kontraktu. */",
    `const MESSAGE_KINDS = ${JSON.stringify(names)} as const;`,
    "",
    "/** Rodzaj komunikatu kontraktu. */",
    "type MessageKind = (typeof MESSAGE_KINDS)[number];",
    "",
  ];
  for (const name of names) {
    const node = contract.$defs[name] as SchemaNode;
    if (node.description !== undefined) lines.push(`/** ${node.description} */`);
    lines.push(`interface ${pascalCase(name)} ${typeOf(node, "")}`, "");
  }
  lines.push(
    "/** Odwzorowanie rodzaju komunikatu na jego typ. */",
    "interface MessageByKind {",
    ...names.map((name) => `  ${name}: ${pascalCase(name)};`),
    "}",
    "",
    "/** Dowolny komunikat kontraktu. */",
    `type ContractMessage = ${names.map(pascalCase).join(" | ")};`,
    "",
    "/** Schemat kontraktu: definicje komunikatów używane przez walidator w czasie działania. */",
    `const SCHEMA_DEFINITIONS = ${JSON.stringify(contract.$defs, null, 2)} as const;`,
    "",
    "export { CONTRACT_VERSION, CODE_CLI_PROTOCOL_VERSION, MESSAGE_KINDS, SCHEMA_DEFINITIONS };",
    `export type { ContractMessage, MessageByKind, MessageKind, ${names.map(pascalCase).join(", ")} };`,
    "",
  );
  return lines.join("\n");
}

/**
 * Wykonuje polecenie narzędzia: bez opcji wypisuje wynik, `--write` zapisuje plik, `--check` porównuje plik z wynikiem generowania.
 *
 * @param argv Argumenty polecenia.
 * @returns Kod zakończenia: 0 przy powodzeniu, 1 gdy plik jest nieaktualny w trybie `--check`.
 */
function main(argv: readonly string[]): number {
  const root = resolve(import.meta.dir, "..", "..");
  const contract = JSON.parse(readFileSync(join(root, SCHEMA_PATH), "utf8")) as Contract;
  const rendered = render(contract);
  const target = join(root, OUTPUT_PATH);
  if (argv.includes("--write")) {
    writeFileSync(target, rendered, "utf8");
    return 0;
  }
  if (argv.includes("--check")) {
    if (readFileSync(target, "utf8") === rendered) return 0;
    process.stderr.write("Plik wygenerowany jest nieaktualny: uruchom `bun tools/contracts/generate-protocol.ts --write`.\n");
    return 1;
  }
  process.stdout.write(rendered);
  return 0;
}

export { pascalCase, render, typeOf };

if (import.meta.main) process.exit(main(process.argv.slice(2)));

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
