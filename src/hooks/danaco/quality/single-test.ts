// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł hooka pojedynczego uruchomienia testu (zdarzenia `PreToolUse`, `PostToolUse`
// i `PostToolUseFailure` na powłoce, grupa RESOURCES). Odpowiada za odmowę powtórzenia testu, który
// został już wykonany do końca na tym samym stanie kodu repozytorium git, oraz za zapis wyniku
// zakończonego przebiegu, żeby zamiast powtórki dało się przeczytać wynik. Stan kodu to odcisk:
// HEAD, pełna różnica drzewa roboczego względem HEAD oraz rozmiar i czas zmiany plików
// nieśledzonych. Port `quality/single_test.py` serwera; nazwy katalogów i pól zapisu na dysku są
// takie same jak na serwerze, bo oba hooki czytają ten sam katalog stanu wszystkich kont.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { defineGroup, readGroup } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import { writeFileAtomicSync } from "../../../shared/atomic-write.ts";
import type { Clock } from "../../../shared/index.ts";
import { pythonJson } from "../../../shared/python-json.ts";
import { answered, failed, passed } from "../hook-run.ts";
import type { HookRun } from "../hook-run.ts";
import type { HookMessages } from "../messages.ts";
import { pythonSplit, pythonStr, pythonStrip, pythonStripChars, utcStamp } from "../python-format.ts";
import type { MessageValue } from "../python-format.ts";
import { expandUser, expandVariables, joinPath, normalizePath } from "../python-path.ts";
import { pythonRegex } from "../python-regex.ts";

// --- Ustawienia hooka ---
/**
 * Grupa zmiennych SINGLE_TEST. `DANACO_SINGLE_TEST_DIR` wskazuje katalog stanu wprost; bez niej
 * stan leży w podkatalogu `STATE_NAME` pierwszego istniejącego katalogu z `DATA_DIRECTORIES`.
 * Pozostałe zmienne: wiek usuwanych zapisów i odstęp sprzątania w sekundach, największa liczba
 * znaków zapisanego wyjścia, największa liczba plików nieśledzonych w odcisku, limit czasu
 * polecenia git w milisekundach, podstawa regulaminowa, plik regulaminu i narzędzia powłoki.
 */
const SINGLE_TEST = defineGroup("SINGLE_TEST", {
  DIR: { kind: "optional" },
  DATA_DIRECTORIES: { kind: "list", fallback: ["/danaco-nexus/danaco-cache", "/danaco-server/danaco-cache"] },
  STATE_NAME: { kind: "string", fallback: "test-once" },
  CLEANUP_AGE_SECONDS: { kind: "number", fallback: 30 * 86400 },
  CLEANUP_INTERVAL_SECONDS: { kind: "number", fallback: 86400 },
  MAX_OUTPUT: { kind: "number", fallback: 40000 },
  MAX_UNTRACKED: { kind: "number", fallback: 20000 },
  GIT_TIMEOUT_MS: { kind: "number", fallback: 8000 },
  RULES_BASIS: { kind: "string", fallback: "§16.1" },
  RULES_FILE: { kind: "optional" },
  TOOLS: { kind: "list", fallback: ["Bash", "mcp__Danaco__Bash"] },
});

/** Uruchomienie polecenia git w katalogu: wyjście przy kodzie 0, w każdym innym przypadku brak. */
type GitRunner = (directory: string, args: readonly string[]) => Uint8Array | null;

/**
 * Zależności hooka: komunikaty, środowisko, zegar, nazwa konta procesu, katalog roboczy procesu,
 * nazwa hosta oraz opcjonalnie nazwa serwera (zmienna `DANACO_SERVER`), katalog domowy konta
 * używany przy braku zmiennej `HOME` i własne uruchomienie polecenia git.
 */
interface SingleTestDeps {
  messages: HookMessages;
  env: EnvSource;
  clock: Clock;
  account: string;
  workingDirectory: string;
  hostName: string;
  server?: string;
  homeDirectory?: string;
  git?: GitRunner;
}

// --- Nazwy zapisu na dysku (wspólne z hookiem serwera) ---
/** Podkatalog konta z plikami wyjścia zakończonych przebiegów. */
const RESULTS_DIRECTORY = "wyniki";

/** Podkatalog konta z przebiegami rozpoczętymi, które nie mają jeszcze wyniku. */
const PENDING_DIRECTORY = "oczekujace";

/** Plik znacznika ostatniego sprzątania katalogu konta. */
const CLEANUP_MARKER = ".sprzatanie";

/** Wartość wchodząca do odcisku zamiast HEAD w repozytorium bez żadnej rewizji. */
const NO_COMMIT = "brak-commitu";

// --- Wzorce rozpoznania testu ---
/** Przedrostki polecenia pomijane przed rozpoznaniem: przypisania zmiennych, `sudo`, `timeout`… */
const PREFIXES = pythonRegex(
  String.raw`^(?:(?:[A-Za-z_][A-Za-z0-9_]*=\S*|sudo(?:\s+-\S+)*|env|command|exec|time|nice(?:\s+-n\s*-?\d+)?|ionice(?:\s+-\S+)*` +
    String.raw`|timeout(?:\s+-\S+)*\s+\d+[smhd]?|stdbuf(?:\s+-\S+)*|nohup|setsid)\s+)+`,
);

/** Polecenia uruchamiające test: pytest, unittest, go, cargo, menedżery Node, testy Danaco. */
const TEST_PATTERNS = [
  String.raw`^(?:\S*/)?python[0-9.]*(?:\s+-[A-Za-z]+)*\s+-m\s+(?:pytest|unittest|testy(?:\.\S+)?)(?:\s|$)`,
  String.raw`^(?:\S*/)?(?:pytest|py\.test)(?:\s|$)`,
  String.raw`^(?:\S*/)?go\s+test(?:\s|$)`,
  String.raw`^(?:\S*/)?cargo\s+(?:test|nextest)(?:\s|$)`,
  String.raw`^(?:\S*/)?(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|e2e|test:\S+)(?:\s|$)`,
  String.raw`^(?:\S*/)?(?:npx|bunx|pnpm\s+exec|yarn)\s+(?:vitest|jest|mocha|playwright\s+test)(?:\s|$)`,
  String.raw`^(?:\S*/)?(?:vitest|jest|mocha)(?:\s|$)`,
  String.raw`^(?:\S*/)?playwright\s+test(?:\s|$)`,
  String.raw`^(?:\S*/)?danaco-[\w-]*-(?:testy|tests)(?:\s|$)`,
  String.raw`^(?:\S*/)?danaco-(?:skill|descriptions|opisy)-test(?:\s|$)`,
  String.raw`^(?:\S*/)?danaco-[\w-]*-hook\s+--test(?:\s|$)`,
].map((source) => pythonRegex(source));

/** Opcje, przy których polecenie testu niczego nie uruchamia (pomoc, wersja, sam wykaz testów). */
const WITHOUT_LAUNCH = pythonRegex(String.raw`(?:^|\s)(?:--help|-h|--version|--collect-only|--co|--list|--listTests)(?:\s|$)`);

/** Znacznik dokumentu wbudowanego w wierszu polecenia (`<<EOF`, `<<-'EOF'`). */
const HEREDOC_MARKER = pythonRegex(String.raw`<<-?\s*['\"]?([A-Za-z_][A-Za-z0-9_]*)['\"]?`, { global: true });

/** Tekst w apostrofach albo w cudzysłowie (z ucieczkami). */
const QUOTED = pythonRegex(String.raw`'[^']*'|\"(?:[^\"\\]|\\.)*\"`, { global: true });

/** Operatory powłoki rozdzielające pojedyncze polecenia. */
const OPERATORS = pythonRegex(String.raw`\|\||&&|[|;&\n]`);

/** Polecenie zmiany katalogu z jednym argumentem. */
const DIRECTORY_CHANGE = pythonRegex(String.raw`^(?:cd|pushd)\s+(\S+)$`);

/**
 * Wynik narzędzia powłoki uruchomionego w tle (`JOB job-N`) albo przeniesionego w tło po limicie
 * czasu (`BG … job-N`).
 */
const BACKGROUND_RESULT = pythonRegex(String.raw`(?m)^(?:JOB|BG)\b.*\bjob-\d+`);

/** Zamiana operatorów powłoki na znaki zastępcze na czas podziału polecenia. */
const HIDE: Readonly<Record<string, string>> = { "|": "\x01", ";": "\x02", "&": "\x03", "\n": "\x04" };

/** Zamiana znaków zastępczych z powrotem na operatory powłoki. */
const REVEAL: Readonly<Record<string, string>> = { "\x01": "|", "\x02": ";", "\x03": "&", "\x04": "\n" };

// --- Podział polecenia i rozpoznanie testów ---
/** Zamienia znaki tekstu według tablicy; znak spoza tablicy zostaje bez zmian. */
function translateCharacters(text: string, table: Readonly<Record<string, string>>): string {
  let output = "";
  for (const character of text) output += table[character] ?? character;
  return output;
}

/** Usuwa z polecenia treść dokumentów wbudowanych razem z wierszem zamykającym. */
function withoutHeredoc(text: string): string {
  const lines = text.split("\n");
  const kept: string[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? "";
    kept.push(line);
    for (const match of line.matchAll(HEREDOC_MARKER)) {
      index++;
      while (index < lines.length && pythonStrip(lines[index] ?? "") !== match[1]) index++;
    }
    index++;
  }
  return kept.join("\n");
}

/**
 * Dzieli polecenie na pojedyncze polecenia po operatorach powłoki; operatory w cudzysłowach
 * nie dzielą.
 */
function commandSegments(text: string): string[] {
  const hidden = withoutHeredoc(text).replace(QUOTED, (quoted) => translateCharacters(quoted, HIDE));
  return hidden
    .split(OPERATORS)
    .filter((part) => pythonStrip(part) !== "")
    .map((part) => pythonStrip(translateCharacters(part, REVEAL)));
}

/**
 * Zwraca pary (katalog, znormalizowane polecenie testu) w kolejności wykonania. Polecenie `cd`
 * albo `pushd` zmienia katalog następnych poleceń; `home` to katalog domowy do rozwinięcia `~`.
 */
function testsInCommand(command: string, cwd: string, env: EnvSource = {}, home?: string): [string, string][] {
  let directory = cwd;
  const found: [string, string][] = [];
  for (const segment of commandSegments(command)) {
    const proper = pythonStripChars(segment.replace(PREFIXES, ""), "( )");
    const change = DIRECTORY_CHANGE.exec(proper);
    if (change !== null) {
      const target = expandUser(expandVariables(pythonStripChars(change[1] ?? "", "'\""), env), home);
      directory = normalizePath(joinPath(directory, target));
      continue;
    }
    if (WITHOUT_LAUNCH.test(proper)) continue;
    if (TEST_PATTERNS.some((pattern) => pattern.test(proper))) found.push([directory, pythonSplit(proper).join(" ")]);
  }
  return found;
}

// --- Odcisk stanu kodu ---
/** Zwraca uruchomienie polecenia git przez proces potomny z podanym limitem czasu. */
function gitRunner(timeoutMs: number): GitRunner {
  return (directory, args) => {
    const result = spawnSync("git", ["-c", "safe.directory=*", "-C", directory, ...args], {
      timeout: timeoutMs,
      maxBuffer: Number.POSITIVE_INFINITY,
      stdio: ["ignore", "pipe", "pipe"],
    });
    if (result.error !== undefined || result.status !== 0) return null;
    return result.stdout;
  };
}

/** Czy ścieżka wskazuje istniejący katalog. */
function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Dzieli wyjście `git ls-files -z` na niepuste nazwy i sortuje je bajtowo. */
function untrackedNames(output: Uint8Array): Buffer[] {
  const names: Buffer[] = [];
  let start = 0;
  for (let index = 0; index <= output.length; index++) {
    if (index < output.length && output[index] !== 0) continue;
    if (index > start) names.push(Buffer.from(output.subarray(start, index)));
    start = index + 1;
  }
  return names.sort(Buffer.compare);
}

/**
 * Zwraca parę (korzeń repozytorium, odcisk stanu kodu) albo `null` poza repozytorium git. Odcisk
 * obejmuje HEAD, różnicę drzewa roboczego względem HEAD oraz nazwę, rozmiar i czas zmiany
 * plików nieśledzonych (najwyżej `maxUntracked`) i ich liczbę.
 */
function codeFingerprint(directory: string, git: GitRunner, maxUntracked: number): [string, string] | null {
  if (!isDirectory(directory)) return null;
  const top = git(directory, ["rev-parse", "--show-toplevel"]);
  if (top === null || top.length === 0) return null;
  const root = pythonStrip(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(top));
  const head = git(root, ["rev-parse", "HEAD"]);
  const difference = git(root, ["diff", "HEAD", "--binary"]);
  const untracked = git(root, ["ls-files", "-o", "--exclude-standard", "-z"]);
  if (difference === null || untracked === null) return null;
  const hash = createHash("sha256");
  hash.update(head !== null && head.length > 0 ? head : Buffer.from(NO_COMMIT));
  hash.update(Buffer.from([0]));
  hash.update(difference);
  const names = untrackedNames(untracked);
  const prefix = Buffer.from(root.endsWith("/") ? root : root + "/");
  for (const name of names.slice(0, maxUntracked)) {
    hash.update(name);
    try {
      const status = lstatSync(name[0] === 0x2f ? name : Buffer.concat([prefix, name]), { bigint: true });
      hash.update("\0(" + String(status.size) + ", " + String(status.mtimeNs) + ")");
    } catch {
      continue;
    }
  }
  hash.update(String(names.length));
  return [root, hash.digest("hex")];
}

/** Zwraca klucz przebiegu: skrót korzenia repozytorium, polecenia testu i odcisku stanu kodu. */
function runKey(root: string, command: string, state: string): string {
  return createHash("sha256").update(`${root}\0${command}\0${state}`).digest("hex").slice(0, 40);
}

// --- Katalog stanu i zapis ---
/** Ustawienia hooka odczytane ze środowiska. */
type SingleTestSettings = ReturnType<typeof readSettings>;

/** Czyta ustawienia hooka ze środowiska. */
function readSettings(env: EnvSource) {
  return readGroup(SINGLE_TEST, env);
}

/**
 * Zwraca katalog stanu: wskazany zmienną `DANACO_SINGLE_TEST_DIR` albo podkatalog stanu
 * w pierwszym istniejącym katalogu danych; bez żadnego z nich hook nie ma stanu.
 */
function singleTestDirectory(env: EnvSource): string | null {
  const settings = readSettings(env);
  if (settings.DIR) return settings.DIR;
  for (const base of settings.DATA_DIRECTORIES) if (isDirectory(base)) return join(base, settings.STATE_NAME);
  return null;
}

/**
 * Zwraca katalog konta w katalogu stanu, tworząc go razem z podkatalogami wyników i przebiegów
 * oczekujących. Nowy katalog stanu dostaje tryb 1777, żeby mogły w nim pisać wszystkie konta.
 */
function singleTestAccountDirectory(base: string, account: string): string {
  if (!isDirectory(base)) {
    mkdirSync(base, { recursive: true });
    chmodSync(base, 0o1777);
  }
  const path = join(base, account);
  mkdirSync(join(path, RESULTS_DIRECTORY), { recursive: true });
  mkdirSync(join(path, PENDING_DIRECTORY), { recursive: true });
  return path;
}

/** Zapisuje tekst JSON przez plik tymczasowy `<ścieżka>.<pid>` i zmianę nazwy. */
function saveJsonText(path: string, text: string): void {
  writeFileAtomicSync(path, text, { temporary: path + "." + process.pid });
}

/** Zapisuje liczbę sekund jak Python liczbę zmiennoprzecinkową (całkowita dostaje `.0`). */
function floatText(seconds: number): string {
  return Number.isInteger(seconds) ? String(seconds) + ".0" : pythonJson(seconds);
}

// --- Wartości zdarzenia według reguł Pythona ---
/** Czy wartość jest zwykłym obiektem (nie tablicą i nie wartością pustą). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Czy wartość z JSON jest prawdziwa w Pythonie: fałszywe są brak, zero i wartości puste. */
function truthy(value: unknown): boolean {
  if (value === null || value === undefined || value === false || value === 0 || value === "") return false;
  if (Array.isArray(value)) return value.length > 0;
  if (isRecord(value)) return Object.keys(value).length > 0;
  return true;
}

/** Zwraca tekst wartości prawdziwej albo pusty napis, jak `str(wartość or "")`. */
function textOrEmpty(value: unknown): string {
  return truthy(value) ? pythonStr(value) : "";
}

/**
 * Zwraca pole zdarzenia jako obiekt; wartość fałszywa daje pusty obiekt, a inna niż obiekt
 * jest błędem.
 */
function recordOrEmpty(value: unknown, name: string): Record<string, unknown> {
  if (!truthy(value)) return {};
  if (!isRecord(value)) throw new TypeError("event field " + name + " is not an object");
  return value;
}

/** Zamienia wartość z zapisu na pole komunikatu: liczba i napis zostają, reszta jak `str()`. */
function messageValue(value: unknown): MessageValue {
  return typeof value === "string" || typeof value === "number" ? value : pythonStr(value);
}

// --- Przed uruchomieniem: odmowa powtórki albo zapis oczekującego przebiegu ---
/** Czy pod ścieżką istnieje wpis systemu plików (także dowiązanie bez celu). */
function linkExists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/** Zwraca zapisy przebiegu o podanym kluczu ze wszystkich kont (katalogi ukryte są pomijane). */
function recordedRuns(base: string, key: string): string[] {
  let accounts: string[];
  try {
    accounts = readdirSync(base);
  } catch {
    return [];
  }
  return accounts
    .filter((account) => !account.startsWith("."))
    .map((account) => join(base, account, key + ".json"))
    .filter(linkExists);
}

/** Zwraca nazwę serwera: podaną wprost albo pierwszy człon nazwy hosta. */
function serverName(deps: SingleTestDeps): string {
  return deps.server || (deps.hostName.split(".")[0] ?? "");
}

/** Zwraca treść odmowy powtórki: komunikat z danymi poprzedniego przebiegu i baner. */
function refusal(test: string, root: string, recordPath: string, deps: SingleTestDeps, settings: SingleTestSettings): HookRun {
  const record: unknown = JSON.parse(readFileSync(recordPath, "utf8"));
  if (!isRecord(record)) throw new TypeError("recorded run is not an object");
  const server = serverName(deps);
  const reason = deps.messages.notice("single_test.denied", {
    test,
    root,
    time: messageValue(record["czas"]),
    account: messageValue(record["konto"]),
    session: Array.from(pythonStr(record["sesja"])).slice(0, 8).join(""),
    result: messageValue(record["plik_wyniku"]),
    server,
    basis: settings.RULES_BASIS,
    rules: settings.RULES_FILE || `/${server}/danaco-config/danaco-server-config/rules/danaco-work-rules.pl.md`,
  });
  return answered(
    deps.messages.attachOfficial({
      hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason },
    }),
  );
}

/**
 * Obsługuje `PreToolUse`: dla każdego testu w poleceniu liczy odcisk kodu i klucz przebiegu; zapis
 * o tym kluczu na dowolnym koncie daje odmowę, a nowe testy są zapisywane jako przebieg oczekujący
 * pod identyfikatorem wywołania. Polecenie poza repozytorium git nie jest blokowane.
 */
function before(event: Record<string, unknown>, deps: SingleTestDeps): HookRun {
  const settings = readSettings(deps.env);
  const command = textOrEmpty(recordOrEmpty(event["tool_input"], "tool_input")["command"]);
  const cwd = truthy(event["cwd"]) ? pythonStr(event["cwd"]) : deps.workingDirectory;
  const home = deps.env["HOME"] !== undefined ? deps.env["HOME"] : deps.homeDirectory;
  const tests = testsInCommand(command, cwd, deps.env, home);
  const base = singleTestDirectory(deps.env);
  if (tests.length === 0 || !base) return passed();
  const git = deps.git ?? gitRunner(settings.GIT_TIMEOUT_MS);
  const keys: { klucz: string; test: string; korzen: string }[] = [];
  for (const [directory, test] of tests) {
    const state = codeFingerprint(directory, git, settings.MAX_UNTRACKED);
    if (state === null) continue;
    const key = runKey(state[0], test, state[1]);
    const recorded = recordedRuns(base, key)[0];
    if (recorded !== undefined) return refusal(test, state[0], recorded, deps, settings);
    keys.push({ klucz: key, test, korzen: state[0] });
  }
  const identifier = textOrEmpty(event["tool_use_id"]);
  if (keys.length > 0 && identifier) {
    const path = join(singleTestAccountDirectory(base, deps.account), PENDING_DIRECTORY, identifier + ".json");
    const session = pythonJson(event["session_id"]);
    saveJsonText(path, `{"klucze": ${pythonJson(keys)}, "sesja": ${session}, "czas": ${floatText(deps.clock.now() / 1000)}}`);
  }
  return passed();
}

// --- Po zakończeniu: zapis wyniku przebiegu ---
/** Czy przebieg działa w tle: nie ma jeszcze wyniku testu, więc nie blokuje powtórki. */
function inBackground(event: Record<string, unknown>, output: string): boolean {
  const input = recordOrEmpty(event["tool_input"], "tool_input");
  return truthy(input["background"]) || truthy(input["run_in_background"]) || BACKGROUND_RESULT.test(output);
}

/**
 * Zwraca tekst wyniku narzędzia: bloki treści narzędzia MCP, pola `stdout` i `stderr` wyniku
 * powłoki (z dopiskiem o zadaniu w tle) albo sam napis.
 */
function resultText(response: unknown): string {
  if (Array.isArray(response)) return response.filter(isRecord).map((block) => textOrEmpty(block["text"])).join("\n");
  if (isRecord(response)) {
    const parts = [textOrEmpty(response["stdout"]), textOrEmpty(response["stderr"])];
    if (truthy(response["backgroundTaskId"])) parts.push(`[uruchomione w tle: ${pythonStr(response["backgroundTaskId"])}]`);
    return parts.filter((part) => part !== "").join("\n");
  }
  return textOrEmpty(response);
}

/** Zwraca nazwy niewidoczne dla wzorca `**` Pythona: pliki i katalogi zaczynające się od kropki. */
function isHidden(name: string): boolean {
  return name.startsWith(".");
}

/** Zwraca wszystkie nieukryte ścieżki pod katalogiem, na każdej głębokości. */
function visiblePaths(directory: string): string[] {
  const paths: string[] = [];
  for (const name of readdirSync(directory)) {
    if (isHidden(name)) continue;
    const path = join(directory, name);
    paths.push(path);
    if (isDirectory(path)) paths.push(...visiblePaths(path));
  }
  return paths;
}

/** Czy ścieżka wskazuje istniejący zwykły plik. */
function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * Sprząta katalog konta nie częściej niż raz na odstęp sprzątania: usuwa pliki starsze niż wiek
 * sprzątania i odnawia znacznik.
 */
function cleanUp(accountDirectory: string, settings: SingleTestSettings, clock: Clock): void {
  const marker = join(accountDirectory, CLEANUP_MARKER);
  const now = clock.now() / 1000;
  if (existsSync(marker) && now - statSync(marker).mtimeMs / 1000 < settings.CLEANUP_INTERVAL_SECONDS) return;
  for (const path of visiblePaths(accountDirectory))
    if (isFile(path) && now - statSync(path).mtimeMs / 1000 > settings.CLEANUP_AGE_SECONDS) unlinkSync(path);
  writeFileSync(marker, "");
}

/** Zwraca końcówkę tekstu o podanej liczbie znaków; zero zostawia cały tekst, jak w Pythonie. */
function lastCharacters(text: string, count: number): string {
  if (count === 0) return text;
  const characters = Array.from(text);
  return characters.length <= count ? text : characters.slice(-count).join("");
}

/** Zwraca wymagane pole wpisu przebiegu oczekującego; brak pola jest błędem. */
function entryField(entry: unknown, name: string): unknown {
  if (!isRecord(entry) || !(name in entry)) throw new TypeError("pending run entry has no field " + name);
  return entry[name];
}

/**
 * Zapisuje wynik zakończonego przebiegu testu: usuwa przebieg oczekujący, a dla każdego klucza
 * zapisuje plik wyjścia i zapis przebiegu. Przebieg przerwany nie zostawia zapisu, więc nie
 * blokuje powtórki; wywołanie bez przebiegu oczekującego nie jest testem.
 */
function saveRun(event: Record<string, unknown>, output: string, interrupted: boolean, deps: SingleTestDeps): HookRun {
  const settings = readSettings(deps.env);
  const base = singleTestDirectory(deps.env);
  const identifier = textOrEmpty(event["tool_use_id"]);
  if (!base || !identifier) return passed();
  const accountDirectory = singleTestAccountDirectory(base, deps.account);
  const pending = join(accountDirectory, PENDING_DIRECTORY, identifier + ".json");
  if (!existsSync(pending)) return passed();
  const data: unknown = JSON.parse(readFileSync(pending, "utf8"));
  unlinkSync(pending);
  if (interrupted) return passed();
  if (!isRecord(data)) throw new TypeError("pending run is not an object");
  const kept = lastCharacters(output, settings.MAX_OUTPUT);
  const time = utcStamp(deps.clock.now());
  const entries = "klucze" in data ? data["klucze"] : [];
  if (!Array.isArray(entries)) throw new TypeError("pending run field klucze is not a list");
  for (const entry of entries) {
    const key = entryField(entry, "klucz");
    const test = entryField(entry, "test");
    const root = entryField(entry, "korzen");
    const resultFile = join(accountDirectory, RESULTS_DIRECTORY, pythonStr(key) + ".txt");
    writeFileSync(resultFile, `# ${pythonStr(test)}\n# ${pythonStr(root)}, ${time}\n\n${kept}\n`, "utf8");
    const record = { czas: time, konto: basename(accountDirectory), sesja: data["sesja"], test, korzen: root, plik_wyniku: resultFile };
    saveJsonText(join(accountDirectory, pythonStr(key) + ".json"), pythonJson(record));
  }
  cleanUp(accountDirectory, settings, deps.clock);
  return passed();
}

/** Obsługuje `PostToolUse`: polecenie zakończyło się powodzeniem, wynik jest w `tool_response`. */
function after(event: Record<string, unknown>, deps: SingleTestDeps): HookRun {
  const response = event["tool_response"];
  const interrupted = isRecord(response) && truthy(response["interrupted"]);
  const text = resultText(response);
  return saveRun(event, text, interrupted || inBackground(event, text), deps);
}

/**
 * Obsługuje `PostToolUseFailure`: polecenie zakończyło się błędem (test niezaliczony), wynik jest
 * w polu `error`, a przerwanie przez Danaco Official w polu `is_interrupt`.
 */
function afterFailure(event: Record<string, unknown>, deps: SingleTestDeps): HookRun {
  return saveRun(event, textOrEmpty(event["error"]), truthy(event["is_interrupt"]), deps);
}

// --- Uruchomienie hooka ---
/** Tryby hooka według argumentu rejestracji, razem z dawnymi nazwami trybów. */
const MODES: Readonly<Record<string, (event: Record<string, unknown>, deps: SingleTestDeps) => HookRun>> = {
  before,
  after,
  "after-failure": afterFailure,
  przed: before,
  po: after,
  "po-bledzie": afterFailure,
};

/**
 * Uruchamia hook w podanym trybie. Zdarzenie innego narzędzia niż powłoka i nieznany tryb nie dają
 * treści; usterka kończy się komunikatem błędu bez decyzji, żeby nie zatrzymać pracy.
 */
function singleTest(event: unknown, mode: string, deps: SingleTestDeps): HookRun {
  try {
    if (!isRecord(event)) return passed();
    const tool = event["tool_name"];
    if (typeof tool !== "string" || !readSettings(deps.env).TOOLS.includes(tool)) return passed();
    const action = Object.hasOwn(MODES, mode) ? MODES[mode] : undefined;
    return action === undefined ? passed() : action(event, deps);
  } catch (error) {
    return failed(deps.messages, "single_test.hook_error", error);
  }
}

export {
  SINGLE_TEST,
  withoutHeredoc,
  commandSegments,
  testsInCommand,
  gitRunner,
  codeFingerprint,
  runKey,
  singleTestDirectory,
  singleTestAccountDirectory,
  inBackground,
  resultText,
  singleTest,
};
export type { GitRunner, SingleTestDeps };
