// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Test architektury granicy lokalnej obsługi tokenów modelu: pula kont, rotacja, rejestr kont dostawcy,
// logowanie OAuth kont i wbudowana brama sesji leżą wyłącznie w podkatalogu local katalogu bramy, a odwołania
// spoza katalogu przechodzą przez jego jedyny punkt wejścia. Dzięki temu usunięcie tej obsługi jest jedną
// zmianą: usunięciem katalogu i odwołań do punktu wejścia.

import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

const ROOT = resolve(import.meta.dir, "..", "..");
const SOURCE = join(ROOT, "src");
const LOCAL = join(SOURCE, "gateway", "local");
const ENTRY = join(LOCAL, "index.ts");

/** Moduły, które przed wydzieleniem granicy leżały bezpośrednio w katalogu bramy i należą do lokalnej obsługi tokenów modelu. */
const LOCAL_MODULES = [
  "pool.ts",
  "rotation.ts",
  "accounts.ts",
  "account-setup.ts",
  "account-control.ts",
  "account-command.ts",
  "account-limits.ts",
  "oauth-login.ts",
  "engine-gateway.ts",
  "exclusion.ts",
  "gateway-command.ts",
  "ledger.ts",
  "limits.ts",
  "log.ts",
  "request-info.ts",
  "headers.ts",
  "json-format.ts",
  "keys.ts",
];

function sourceFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...sourceFiles(path));
    else if (entry.name.endsWith(".ts")) files.push(path);
  }
  return files;
}

/** Zwraca specyfikatory modułów względnych z instrukcji import, export-from i import dynamicznego. */
function relativeSpecifiers(text: string): string[] {
  const found: string[] = [];
  const pattern = /(?:from\s+|import\s*\(\s*|import\s+)"(\.{1,2}\/[^"]+)"/g;
  for (const match of text.matchAll(pattern)) found.push(match[1] ?? "");
  return found;
}

function insideLocal(path: string): boolean {
  return path === LOCAL || path.startsWith(LOCAL + sep);
}

describe("granica lokalnej obsługi tokenów modelu", () => {
  test("wszystkie moduły puli, rotacji i kont dostawcy leżą w katalogu local", () => {
    for (const name of LOCAL_MODULES) {
      expect(existsSync(join(LOCAL, name))).toBe(true);
      expect(existsSync(join(SOURCE, "gateway", name))).toBe(false);
    }
    expect(existsSync(ENTRY)).toBe(true);
  });

  test("poza katalogiem local nic nie importuje jego modułów poza punktem wejścia", () => {
    const violations: string[] = [];
    for (const file of sourceFiles(SOURCE)) {
      if (insideLocal(file)) continue;
      for (const specifier of relativeSpecifiers(readFileSync(file, "utf8"))) {
        const target = resolve(dirname(file), specifier);
        if (insideLocal(target) && target !== ENTRY) violations.push(`${relative(ROOT, file)} -> ${specifier}`);
      }
    }
    expect(violations).toEqual([]);
  });

  test("punkt wejścia jest jedyną drogą także dla importów typów i dla modułów dawnych nazw", () => {
    const legacy = new RegExp(`gateway/(${LOCAL_MODULES.map((name) => name.replace(".ts", "")).join("|")})\\.ts"`);
    const offenders = sourceFiles(SOURCE)
      .filter((file) => !insideLocal(file))
      .filter((file) => legacy.test(readFileSync(file, "utf8")))
      .map((file) => relative(ROOT, file));
    expect(offenders).toEqual([]);
  });

  test("zbiorczy indeks bramy nie eksportuje lokalnej obsługi dalej", () => {
    const index = readFileSync(join(SOURCE, "gateway", "index.ts"), "utf8");
    expect(index).not.toContain("./local/");
    expect(relativeSpecifiers(index).sort()).toEqual(["./remote-gateway.ts", "./user-session.ts"]);
  });

  test("punkt wejścia obejmuje każdy moduł katalogu i nic spoza katalogu", () => {
    const entry = readFileSync(ENTRY, "utf8");
    const exported = relativeSpecifiers(entry).map((specifier) => specifier.replace("./", ""));
    const modules = readdirSync(LOCAL)
      .filter((name) => name.endsWith(".ts") && name !== "index.ts")
      .sort();
    expect(exported.sort()).toEqual(modules);
  });

  test("moduły katalogu local nie importują zbiorczego indeksu bramy ani modułów trybu zdalnego", () => {
    const violations: string[] = [];
    for (const file of sourceFiles(LOCAL)) {
      for (const specifier of relativeSpecifiers(readFileSync(file, "utf8"))) {
        const target = resolve(dirname(file), specifier);
        if (!insideLocal(target) && target.startsWith(join(SOURCE, "gateway") + sep)) violations.push(`${relative(ROOT, file)} -> ${specifier}`);
      }
    }
    expect(violations).toEqual([]);
  });
});

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
