// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: guard (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł chroni ścieżki uznane za poufne oraz dane uwierzytelniające przed odczytem,
//   zapisem i usunięciem. Normalizuje ścieżkę do postaci leksykalnej i rozwiązanej, rozstrzyga, czy
//   leży ona w zakresie chronionym, egzekwuje korzenie do zapisu przestrzeni roboczej oraz zapisuje
//   decyzje do dziennika audytu w postaci skrótu ścieżki, bez ujawniania jej istnienia.
// Zależności: moduły środowiska uruchomieniowego `node:crypto`, `node:fs` i `node:path`, klasa błędu
//   narzędzia oraz typy reguł i strażnicy ścieżek z modułu kontraktu, a także ustawienia rdzenia i
//   źródło zmiennych środowiskowych z modułu ustawień.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, normalize, posix, relative, resolve } from "node:path";
import { ToolError } from "./contract.ts";
import type { GuardRules, PathGuard } from "./contract.ts";
import type { CoreSettings, EnvSource } from "./settings.ts";

/** Odmowa dostępu; komunikat nie ujawnia, czy ścieżka istnieje. */
class PolicyDenied extends ToolError {
  constructor(message = "Ścieżka chroniona: dostęp odrzucony przez politykę.") {
    super("protected_path", message);
    this.name = "PolicyDenied";
  }
}

/** Zewnętrzne źródło decyzji o sekretach instalowane przez Code CLI; bez niego działa lista wbudowana. */
interface SecretsGuard {
  file: string;
  secretPath(path: string, cwd: string): boolean;
}

/** Opcje strażnicy: środowisko, katalog bieżący, ustawienia ochrony, narzędzie, zapis audytu, strażnica sekretów i przestrzeń robocza. */
interface GuardOptions {
  env: EnvSource;
  cwd: string;
  settings: Pick<CoreSettings, "protectedPaths" | "pathHashLength">;
  tool?: string;
  audit?: (event: Record<string, unknown>) => void;
  secrets?: SecretsGuard | null;
  /** Przestrzeń robocza sesji; bez niej strażnica nie zna adresów `alias:ścieżka` ani trybu zapisu korzeni. */
  workspace?: WorkspaceGate | null;
  /**
   * Cel zdalny: ścieżki są rozwiązywane leksykalnie według zasad POSIX względem katalogu domowego celu, bez
   * odwołań do dowiązań systemu plików hosta lokalnego. Reguły ochrony obowiązują tak samo jak lokalnie.
   */
  remote?: { home: string } | null;
}

/** Zasady rozwiązywania ścieżek: katalog domowy dla `~` oraz wybór składni ścieżek (celu zdalnego albo hosta). */
interface PathRules {
  home: string | null;
}

/** Przestrzeń robocza podłączana przez integratora: rozwiązuje adres `alias:ścieżka` i odmawia zapisu poza korzeniami do zapisu. */
interface WorkspaceGate {
  check(op: "read" | "write" | "delete", address: string, cwd?: string): string;
}

const ALWAYS_SEGMENTS = [".gnupg"];
const BUILTIN_SEGMENTS = [".sekrety", ".ssh", ".gnupg", ".aws"];
const BUILTIN_NAMES = [".netrc", ".pgpass", "id_rsa", "id_ed25519", "id_ecdsa", "id_dsa"];
const ENV_TEMPLATE_SUFFIXES = [".example", ".sample", ".template", ".dist", ".tpl"];
const BUILTIN_TREES = ["/root", "/etc/danaco/secrets"];
const BUILTIN_PREFIXES = ["/etc/shadow", "/etc/gshadow"];
/** Wnętrze repozytorium git: zapis i usuwanie wyłącznie poleceniami git, nigdy narzędziami plików. */
const REPOSITORY_SEGMENTS = [".git"];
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
  if (typeof path !== "string" || path.trim() === "" || path.includes("\u0000")) throw new PolicyDenied("Ścieżka jest pusta albo zawiera bajt zerowy.");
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

function segmentHit(path: string, segments: string[]): boolean {
  return path.split("/").some((part) => segments.includes(part));
}

function isEnvFile(name: string): boolean {
  if (name === ".env" || name.endsWith(".env")) return true;
  return name.startsWith(".env.") && !ENV_TEMPLATE_SUFFIXES.some((suffix) => name.endsWith(suffix));
}

function builtinHit(path: string): boolean {
  const name = basename(path);
  if (isEnvFile(name) || BUILTIN_NAMES.includes(name)) return true;
  return BUILTIN_TREES.some((tree) => isUnder(path, tree)) || BUILTIN_PREFIXES.some((prefix) => path.startsWith(prefix));
}

/** Strażnica ścieżek chronionych i sekretów; decyzje trafiają do dziennika jako skrót ścieżki. */
class Guard implements PathGuard {
  readonly #options: GuardOptions;

  constructor(options: GuardOptions) {
    this.#options = options;
    this.#rules = options.remote === undefined || options.remote === null ? LOCAL_RULES : { home: options.remote.home };
  }

  readonly #rules: PathRules;

  /** Zwraca korzenie chronione skonfigurowane przez Operatora, w postaci leksykalnej i rozwiązanej. */
  roots(): string[] {
    const { env, cwd, settings } = this.#options;
    const roots: string[] = [];
    for (const entry of settings.protectedPaths.split(":").filter((item) => item.trim() !== "")) {
      const lexical = absolute(entry, cwd, env, this.#rules);
      for (const item of [lexical, realpathLoose(lexical, this.#rules)]) if (!roots.includes(item)) roots.push(item);
    }
    return roots;
  }

  /** Zwraca zestaw obowiązujących reguł ochrony, zależny od obecności zewnętrznej strażnicy sekretów. */
  rules(): GuardRules {
    const external = (this.#options.secrets ?? null) !== null;
    return {
      roots: this.roots(),
      segments: external ? [...ALWAYS_SEGMENTS] : [...BUILTIN_SEGMENTS],
      names: external ? [] : [".env", ".env.*", "*.env", ...BUILTIN_NAMES],
      trees: external ? [] : [...BUILTIN_TREES],
      prefixes: external ? [] : [...BUILTIN_PREFIXES],
      repositorySegments: [...REPOSITORY_SEGMENTS],
      external,
    };
  }

  /**
   * Rozstrzyga, czy ścieżka jest chroniona według korzeni skonfigurowanych oraz reguł wbudowanych lub
   * zewnętrznej strażnicy sekretów. Ścieżka niepoprawna jest traktowana jako chroniona.
   *
   * @param path Ścieżka poddawana sprawdzeniu.
   * @param cwd Katalog bieżący rozwiązujący ścieżki względne; domyślnie katalog z opcji strażnicy.
   * @returns Wartość `true`, gdy ścieżka jest chroniona.
   */
  isProtected(path: unknown, cwd?: string): boolean {
    const directory = cwd ?? this.#options.cwd;
    let pair: [string, string];
    try {
      pair = canonical(path, directory, this.#options.env, this.#options.remote);
    } catch {
      return true;
    }
    const candidates = pair[0] === pair[1] ? [pair[0]] : pair;
    const roots = this.roots();
    if (candidates.some((item) => roots.some((root) => isUnder(item, root)))) return true;
    const secrets = this.#options.secrets ?? null;
    if (secrets === null) return candidates.some((item) => segmentHit(item, BUILTIN_SEGMENTS) || builtinHit(item));
    return candidates.some((item) => segmentHit(item, ALWAYS_SEGMENTS) || this.#external(secrets, item, directory));
  }

  /**
   * Sprawdza dopuszczalność operacji na ścieżce i zwraca jej postać rozwiązaną, zapisując decyzję do
   * dziennika audytu. Odmawia dostępu do ścieżek chronionych oraz zapisu i usuwania we wnętrzu
   * repozytorium, a także egzekwuje korzenie do zapisu przestrzeni roboczej.
   *
   * @param op Rodzaj operacji, na przykład odczyt, zapis albo usunięcie.
   * @param path Ścieżka albo adres przestrzeni roboczej poddawany sprawdzeniu.
   * @param cwd Katalog bieżący rozwiązujący ścieżki względne; domyślnie katalog z opcji strażnicy.
   * @returns Rozwiązana bezwzględna ścieżka docelowa, gdy operacja jest dopuszczalna.
   * @throws PolicyDenied, gdy dostęp jest odrzucony, albo błąd przestrzeni roboczej przy naruszeniu jej korzeni.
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
    const denied = this.isProtected(target, directory) || (WRITING_OPERATIONS.includes(op) && segmentHit(real, REPOSITORY_SEGMENTS));
    const hash = createHash("sha256").update(real, "utf8").digest("hex").slice(0, this.#options.settings.pathHashLength);
    if (denied) {
      this.#record({ op, decision: "deny", path_hash: hash });
      throw new PolicyDenied();
    }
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

  /**
   * Dzieli zbiór ścieżek na dopuszczone oraz pomija chronione, zwracając liczbę pominiętych.
   *
   * @param paths Zbiór ścieżek do podziału.
   * @param cwd Katalog bieżący rozwiązujący ścieżki względne; domyślnie katalog z opcji strażnicy.
   * @returns Para zawierająca listę ścieżek dopuszczonych oraz liczbę ścieżek pominiętych.
   */
  partition(paths: Iterable<string>, cwd?: string): [string[], number] {
    const allowed: string[] = [];
    let hidden = 0;
    for (const item of paths) {
      if (this.isProtected(item, cwd)) hidden += 1;
      else allowed.push(item);
    }
    return [allowed, hidden];
  }

  /** Wzorce wykluczeń dla `rg --glob` obejmujące człony chronione i wpisy listy leżące w `root`. */
  exclusionGlobs(root: string): string[] {
    const segments = (this.#options.secrets ?? null) === null ? BUILTIN_SEGMENTS : ALWAYS_SEGMENTS;
    const patterns = segments.map((name) => "!**/" + name + "/**");
    const remote = this.#rules.home !== null;
    const base = realpathLoose(remote ? posix.resolve(root) : resolve(root), this.#rules);
    for (const item of this.roots()) if (isUnder(item, base) && item !== base) patterns.push("!**/" + (remote ? posix.relative(base, item) : relative(base, item)) + "/**");
    return patterns;
  }

  #external(secrets: SecretsGuard, path: string, cwd: string): boolean {
    try {
      return secrets.secretPath(path, cwd) || secrets.secretPath(path + "/", cwd);
    } catch {
      return true;
    }
  }

  #record(event: Record<string, unknown>): void {
    this.#options.audit?.({ event: "path", tool: this.#options.tool ?? "", ...event });
  }
}

export { PolicyDenied, Guard, canonical, isUnder };
export type { SecretsGuard, GuardOptions, WorkspaceGate };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
