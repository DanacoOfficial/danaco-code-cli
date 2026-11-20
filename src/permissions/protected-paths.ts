// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: protected-paths (sektor uprawnień Danaco Code).
// Odpowiedzialność: moduł buduje jedną listę ścieżek chronionych, łącząc reguły kontroli rdzenia
//   narzędzi natywnych z regułami sekretów kontroli hooków Code CLI, i udostępnia ocenę, czy ścieżka
//   jest chroniona dla operacji odczytu albo zapisu, z pamięcią podręczną wyników oceny sekretów.
// Zależności: moduł korzysta z kontroli sekretów hooków, z klasy Guard i funkcji readSettings rdzenia
//   narzędzi natywnych, ze źródła komunikatów Danaco oraz z typu EnvSource modułu config.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { EnvSource } from "../config/index.ts";
import { secretPath as hookSecretPath, nodeGuardSystem } from "../hooks/danaco/guards/secrets-guard.ts";
import type { GuardContext, GuardSystem } from "../hooks/danaco/guards/secrets-guard.ts";
import { danacoMessages } from "../hooks/danaco/messages-source.ts";
import { Guard, readSettings } from "../tools/native/core/index.ts";
import type { SecretsGuard } from "../tools/native/core/index.ts";

/**
 * Opcje tworzenia zestawu ścieżek chronionych. Pole `env` dostarcza źródło zmiennych konfiguracji,
 * pole `cwd` katalog roboczy odniesienia, a pole `system` opcjonalną implementację systemu kontroli
 * wykorzystywaną przy ocenie sekretów.
 */
interface ProtectedPathsOptions {
  env: EnvSource;
  cwd: string;
  system?: GuardSystem;
}

/**
 * Zestaw ścieżek chronionych sesji stanowiący zarazem źródło sekretów dla kontroli rdzenia oraz
 * narzędzie oceny, czy ścieżka jest chroniona dla danej operacji w politykach Code CLI.
 */
interface ProtectedPaths {
  secrets: SecretsGuard;
  /**
   * Ocenia, czy ścieżka jest chroniona dla danej operacji. Ochrona obejmuje sekrety, wpisy listy
   * Operatora oraz — przy operacji zapisu — wnętrze repozytorium git.
   *
   * @param path Ścieżka poddawana ocenie.
   * @param operation Rodzaj operacji: odczyt albo zapis.
   * @param cwd Opcjonalny katalog roboczy odniesienia.
   * @returns Wartość logiczna „prawda”, gdy ścieżka jest chroniona dla danej operacji.
   */
  isProtected(path: string, operation: "read" | "write", cwd?: string): boolean;
}

const CACHE_LIMIT = 4096;
const SOURCE_FILE = import.meta.path;

function textEnv(env: EnvSource): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

/** Reguły wbudowane rdzenia bez listy Operatora i bez źródła zewnętrznego. */
function builtinGuard(env: Record<string, string>, cwd: string): Guard {
  const settings = readSettings({});
  return new Guard({ env, cwd, settings: { protectedPaths: "", pathHashLength: settings.pathHashLength }, secrets: null });
}

/**
 * Tworzy zestaw ścieżek chronionych na podstawie podanych opcji, łącząc reguły wbudowane kontroli
 * rdzenia z regułami sekretów kontroli hooków oraz utrzymując pamięć podręczną wyników oceny.
 *
 * @param options Opcje obejmujące źródło zmiennych konfiguracji, katalog roboczy oraz opcjonalny
 *   system kontroli.
 * @returns Zestaw ścieżek chronionych udostępniający źródło sekretów oraz ocenę ochrony ścieżki.
 */
function createProtectedPaths(options: ProtectedPathsOptions): ProtectedPaths {
  const env = textEnv(options.env);
  const builtin = builtinGuard(env, options.cwd);
  const system = options.system ?? nodeGuardSystem();
  const seen = new Map<string, boolean>();
  let context: GuardContext | undefined;
  const hookVerdict = (path: string, cwd: string): boolean => {
    context ??= { messages: danacoMessages(), env: options.env, system, cwd };
    return hookSecretPath(path, { ...context, cwd });
  };
  const secret = (path: string, cwd: string): boolean => {
    const key = cwd + "\u0000" + path;
    const known = seen.get(key);
    if (known !== undefined) return known;
    const verdict = builtin.isProtected(path, cwd) || hookVerdict(path, cwd);
    if (seen.size >= CACHE_LIMIT) seen.clear();
    seen.set(key, verdict);
    return verdict;
  };
  const secrets: SecretsGuard = { file: SOURCE_FILE, secretPath: secret };
  const full = new Guard({ env, cwd: options.cwd, settings: readSettings(env), secrets });
  return {
    secrets,
    isProtected(path, operation, cwd) {
      if (full.isProtected(path, cwd)) return true;
      if (operation === "read") return false;
      try {
        full.check("write", path, cwd);
        return false;
      } catch {
        return true;
      }
    },
  };
}

export { createProtectedPaths };
export type { ProtectedPaths, ProtectedPathsOptions };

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
