// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: guard (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł sprawdza dopuszczalność operacji na ścieżce. Normalizuje ścieżkę do postaci
//   leksykalnej i rozwiązanej, rozstrzyga adresy przestrzeni roboczej, egzekwuje korzenie do zapisu
//   przestrzeni roboczej oraz zapisuje decyzje do dziennika audytu w postaci skrótu ścieżki, bez
//   ujawniania jej istnienia.
// Zależności: moduły środowiska uruchomieniowego `node:crypto`, `node:fs` i `node:path`, klasa błędu
//   narzędzia oraz typ strażnika ścieżek z modułu kontraktu, a także ustawienia rdzenia i źródło
//   zmiennych środowiskowych z modułu ustawień.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, normalize, posix } from "node:path";
import { ToolError } from "./contract.ts";
import type { PathGuard } from "./contract.ts";
import type { CoreSettings, EnvSource } from "./settings.ts";

/** Typ dotyczy: opcje strażnicy: środowisko, katalog bieżący, ustawienia, narzędzie, zapis audytu i przestrzeń robocza. */
interface GuardOptions {
  env: EnvSource;
  cwd: string;
  settings: Pick<CoreSettings, "pathHashLength">;
  tool?: string;
  audit?: (event: Record<string, unknown>) => void;
  /** Przestrzeń robocza sesji; bez niej strażnica nie zna adresów `alias:ścieżka` ani trybu zapisu korzeni. */
  workspace?: WorkspaceGate | null;
  /**
   * Cel zdalny: ścieżki są rozwiązywane leksykalnie według zasad POSIX względem katalogu domowego celu, bez
   * odwołań do dowiązań systemu plików hosta lokalnego.
   */
  remote?: { home: string } | null;
}

/** Typ dotyczy: zasady rozwiązywania ścieżek: katalog domowy dla `~` oraz wybór składni ścieżek (celu zdalnego albo hosta). */
interface PathRules {
  home: string | null;
}

/** Przestrzeń robocza podłączana przez integratora: rozwiązuje adres `alias:ścieżka` i odmawia zapisu poza korzeniami do zapisu. */
interface WorkspaceGate {
  check(op: "read" | "write" | "delete", address: string, cwd?: string): string;
}

const WRITING_OPERATIONS = ["write", "delete"];

const SESSION_PREFIX = "$DANACO_SESSION";

/** Rozwija `~` oraz przedrostek `$DANACO_SESSION` (zapis zwięzły ścieżek w wynikach narzędzi sesji). */
function expandUser(path: string, env: EnvSource, rules: PathRules): string {
  if (path === "~" || path.startsWith("~/")) return (rules.home ?? env["HOME"] ?? "~") + path.slice(1);
  const session = env["DANACO_SESSION"];
  if (rules.home === null && session !== undefined && session !== "" && (path === SESSION_PREFIX || path.startsWith(SESSION_PREFIX + "/"))) return session + path.slice(SESSION_PREFIX.length);
  return path;
}

/** Rozwiązuje dowiązania najgłębszego istniejącego przodka i dokleja brakującą resztę; cel zdalny zostaje w postaci leksykalnej. */
function realpathLoose(path: string, rules: PathRules): string {
  if (rules.home !== null) return path;
  let current = path;
  let rest = "";
  for (;;) {
    try {
      return rest === "" ? realpathSync(current) : join(realpathSync(current), rest);
    } catch {
      const parent = dirname(current);
      if (parent === current) return path;
      rest = rest === "" ? basename(current) : join(basename(current), rest);
      current = parent;
    }
  }
}

function absolute(path: string, cwd: string, env: EnvSource, rules: PathRules): string {
  const expanded = expandUser(path.trim(), env, rules);
  const kit = rules.home === null ? { isAbsolute, join, normalize } : { isAbsolute: posix.isAbsolute, join: posix.join, normalize: posix.normalize };
  return kit.normalize(kit.isAbsolute(expanded) ? expanded : kit.join(cwd, expanded)).replace(/(.)\/+$/, "$1");
}

const LOCAL_RULES: PathRules = { home: null };

/**
 * Postać leksykalna i rozwiązana ścieżki; wartość pusta albo z bajtem zerowym jest odrzucana.
 *
 * @param path Ścieżka wejściowa.
 * @param cwd Katalog bieżący rozwiązujący ścieżki względne.
 * @param env Zmienne środowiskowe rozwijające `~` i przedrostek sesji.
 * @param remote Katalog domowy celu zdalnego; pominięcie oznacza ścieżkę hosta lokalnego.
 * @returns Para: postać leksykalna i postać rozwiązana ścieżki.
 */
function canonical(path: unknown, cwd: string, env: EnvSource, remote?: { home: string } | null): [string, string] {
  if (typeof path !== "string" || path.trim() === "" || path.includes("\u0000")) throw new ToolError("invalid_argument", "Ścieżka jest pusta albo zawiera bajt zerowy.");
  const rules: PathRules = remote === undefined || remote === null ? LOCAL_RULES : { home: remote.home };
  const lexical = absolute(path, cwd, env, rules);
  return [lexical, realpathLoose(lexical, rules)];
}

/**
 * Rozstrzyga, czy ścieżka leży w poddrzewie wyznaczonym przez korzeń.
 *
 * @param path Bezwzględna ścieżka poddawana sprawdzeniu.
 * @param root Bezwzględna ścieżka korzenia poddrzewa.
 * @returns Wartość `true`, gdy ścieżka jest korzeniem albo leży w jego poddrzewie.
 */
function isUnder(path: string, root: string): boolean {
  const trimmed = root.replace(/\/+$/, "") || "/";
  return path === trimmed || path.startsWith(trimmed + "/") || trimmed === "/";
}

/** Strażnica ścieżek; decyzje trafiają do dziennika jako skrót ścieżki. */
class Guard implements PathGuard {
  readonly #options: GuardOptions;

  constructor(options: GuardOptions) {
    this.#options = options;
  }

  /**
   * Sprawdza dopuszczalność operacji na ścieżce i zwraca jej postać rozwiązaną, zapisując decyzję do
   * dziennika audytu. Egzekwuje korzenie do zapisu przestrzeni roboczej.
   *
   * @param op Rodzaj operacji, na przykład odczyt, zapis albo usunięcie.
   * @param path Ścieżka albo adres przestrzeni roboczej poddawany sprawdzeniu.
   * @param cwd Katalog bieżący rozwiązujący ścieżki względne; domyślnie katalog z opcji strażnicy.
   * @returns Rozwiązana bezwzględna ścieżka docelowa, gdy operacja jest dopuszczalna.
   * @throws Błąd przestrzeni roboczej przy naruszeniu jej korzeni albo błąd niepoprawnej ścieżki.
   */
  check(op: string, path: unknown, cwd?: string): string {
    const directory = cwd ?? this.#options.cwd;
    let real: string;
    let target: unknown;
    try {
      target = this.#located(path, directory);
      real = canonical(target, directory, this.#options.env, this.#options.remote)[1];
    } catch (failure) {
      this.#record({ op, decision: "deny", reason: "invalid" });
      throw failure;
    }
    const hash = createHash("sha256").update(real, "utf8").digest("hex").slice(0, this.#options.settings.pathHashLength);
    this.#workspace(op, real, directory, hash);
    this.#record({ op, decision: "allow", path_hash: hash });
    return real;
  }

  /** Adres `alias:ścieżka` zastępuje ścieżka z przestrzeni roboczej; zwykła ścieżka zostaje bez zmian. */
  #located(path: unknown, directory: string): unknown {
    const workspace = this.#options.workspace ?? null;
    if (workspace === null || typeof path !== "string" || !path.includes(":")) return path;
    const resolved = workspace.check("read", path, directory);
    return resolved === canonical(path, directory, this.#options.env, this.#options.remote)[1] ? path : resolved;
  }

  /** Zapis i usunięcie poza korzeniami do zapisu przestrzeni roboczej odrzuca jej własny błąd `workspace_*`. */
  #workspace(op: string, real: string, directory: string, hash: string): void {
    const workspace = this.#options.workspace ?? null;
    if (workspace === null || !WRITING_OPERATIONS.includes(op)) return;
    try {
      workspace.check(op === "delete" ? "delete" : "write", real, directory);
    } catch (failure) {
      this.#record({ op, decision: "deny", reason: "workspace", path_hash: hash });
      throw failure;
    }
  }

  #record(event: Record<string, unknown>): void {
    this.#options.audit?.({ event: "path", tool: this.#options.tool ?? "", ...event });
  }
}

export { Guard, canonical, isUnder };
export type { GuardOptions, WorkspaceGate };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
