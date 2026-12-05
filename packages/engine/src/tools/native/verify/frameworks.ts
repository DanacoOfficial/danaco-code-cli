// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/verify/frameworks.ts
// Responsibility:   Moduł frameworks.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: weryfikacja — frameworki testowe.
 *
 * Moduł rozpoznaje w katalogu projektu obsługiwane frameworki testowe, buduje dla wybranego
 * frameworka wiersz poleceń z raportem maszynowym i opcjonalnym pomiarem pokrycia oraz sprowadza
 * różne formaty wyniku (JUnit XML, strumień zdarzeń `go test`, raport `jest`, wyjście `cargo test`
 * oraz TAP i wiersze tekstowe) do jednolitego wykazu przypadków testowych z porównywalnym
 * identyfikatorem, statusem, czasem i treścią awarii.
 *
 * Zależności: moduł systemu plików i ścieżek środowiska wykonawczego, warstwa rdzenia narzędzi
 * oraz moduł wspólny programu.
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco Official; wszelkie prawa zastrzeżone.
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { EnvSource } from "../core/index.ts";
import { commandLineArgv, findProgram, readJson } from "./common.ts";

/** To obsługiwane frameworki testowe wraz z trybem własnego polecenia, w kolejności pierwszeństwa wykrycia. */
const FRAMEWORKS = ["bun", "vitest", "jest", "npm", "pytest", "go", "cargo", "custom"] as const;

/** To identyfikator obsługiwanego frameworka testowego albo polecenia własnego. */
type FrameworkId = (typeof FRAMEWORKS)[number];
/** To wynik pojedynczego przypadku testowego: zaliczony, niezaliczony albo pominięty. */
type CaseStatus = "pass" | "fail" | "skip";

/** Pojedynczy przypadek testowy z kluczem porównania, nazwą, grupą, plikiem, wynikiem, czasem trwania i komunikatem. */
interface TestCase {
  /** To klucz porównania między przebiegami: plik, grupa i nazwa. */
  id: string;
  name: string;
  group: string;
  file: string;
  status: CaseStatus;
  ms: number;
  message: string;
}

/** To żądanie zaplanowania przebiegu testów: framework, katalog, środowisko, cele, filtr, zatrzymanie po pierwszym błędzie i przypadki do ponowienia. */
interface PlanRequest {
  framework: FrameworkId;
  dir: string;
  env: EnvSource;
  targets: string[];
  filter: string | null;
  bail: boolean;
  /** Przypadki do ponowienia; pusta tablica oznacza cały zakres. */
  only: TestCase[];
  /** To ścieżka pliku raportu w katalogu sesji. */
  report: string;
  /** Plik albo katalog raportu pokrycia w katalogu sesji; `null` wyłącza pomiar pokrycia. */
  coverage: string | null;
  command: string | null;
}

/** To plan przebiegu testów: framework, argumenty polecenia, plik raportu, plik pokrycia, uwagi oraz zmienne środowiska. */
interface TestPlan {
  framework: FrameworkId;
  argv: string[];
  report: string | null;
  /** Plik raportu pokrycia, który powstanie po przebiegu. */
  coverageFile: string | null;
  notes: string[];
  /** Zmienne środowiska procesu testów; kierują pliki robocze frameworka do katalogu sesji. */
  env?: Record<string, string>;
}

/** To odczytane pola manifestu pakietu istotne dla rozpoznania frameworka testowego. */
interface PackageManifest {
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  jest?: unknown;
  prettier?: unknown;
}

function escapePattern(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function namesPattern(cases: readonly TestCase[]): string {
  return "(?:" + [...new Set(cases.map((item) => escapePattern(item.name)))].join("|") + ")$";
}

function filesOf(cases: readonly TestCase[]): string[] {
  return [...new Set(cases.map((item) => item.file).filter((file) => file !== ""))];
}

/** Czyta manifest `package.json` katalogu projektu; zwraca wartość null, gdy manifest nie istnieje albo jest niepoprawny. */
function readPackage(dir: string): PackageManifest | null {
  return readJson<PackageManifest>(join(dir, "package.json"));
}

/** Sprawdza, czy w katalogu projektu istnieje którykolwiek z plików o podanych nazwach. */
function hasAny(dir: string, names: readonly string[]): boolean {
  return names.some((name) => existsSync(join(dir, name)));
}

function nodeFrameworks(dir: string): FrameworkId[] {
  const manifest = readPackage(dir);
  const found: FrameworkId[] = [];
  const script = manifest?.scripts?.["test"] ?? "";
  const packages = { ...manifest?.dependencies, ...manifest?.devDependencies };
  if (hasAny(dir, ["bunfig.toml", "bun.lock", "bun.lockb"]) || /\bbun test\b/.test(script)) found.push("bun");
  if ("vitest" in packages || hasAny(dir, ["vitest.config.ts", "vitest.config.js", "vitest.config.mts"])) found.push("vitest");
  if ("jest" in packages || manifest?.jest !== undefined || hasAny(dir, ["jest.config.js", "jest.config.ts", "jest.config.mjs", "jest.config.cjs"])) found.push("jest");
  if (found.length === 0 && script !== "" && !/no test specified/.test(script)) found.push("npm");
  if (found.length === 0 && hasScriptTests(dir)) found.push("bun");
  return found;
}

/** To pliki testów JavaScript albo TypeScript w katalogu projektu i w zwyczajowych podkatalogach. */
function hasScriptTests(dir: string): boolean {
  for (const folder of [".", "test", "tests", "__tests__", "src"]) {
    const path = join(dir, folder);
    if (existsSync(path) && statSync(path).isDirectory() && readdirSync(path).some((name) => /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(name))) return true;
  }
  return false;
}

function hasPythonTests(dir: string): boolean {
  if (hasAny(dir, ["pytest.ini", "conftest.py", "tox.ini"])) return true;
  for (const name of ["pyproject.toml", "setup.cfg"]) {
    const path = join(dir, name);
    if (existsSync(path) && /\[tool[.:]pytest|\[pytest\]/.test(readFileSync(path, "utf8"))) return true;
  }
  for (const folder of [".", "tests", "test"]) {
    const path = join(dir, folder);
    if (existsSync(path) && readdirSync(path).some((name) => /^test_.*\.py$|_test\.py$/.test(name))) return true;
  }
  return false;
}

/** To frameworki testowe wykryte w katalogu projektu, w kolejności pierwszeństwa. */
function detectFrameworks(dir: string): FrameworkId[] {
  const found = nodeFrameworks(dir);
  if (hasPythonTests(dir)) found.push("pytest");
  if (existsSync(join(dir, "go.mod"))) found.push("go");
  if (existsSync(join(dir, "Cargo.toml"))) found.push("cargo");
  return found;
}

function bunPlan(request: PlanRequest): TestPlan {
  const argv = ["bun", "test", ...(request.only.length > 0 ? filesOf(request.only) : request.targets), "--reporter=junit", "--reporter-outfile=" + request.report];
  if (request.only.length > 0) argv.push("-t", namesPattern(request.only));
  else if (request.filter !== null) argv.push("-t", request.filter);
  if (request.bail) argv.push("--bail");
  if (request.coverage !== null) argv.push("--coverage", "--coverage-reporter=lcov", "--coverage-dir=" + request.coverage);
  return { framework: "bun", argv, report: request.report, coverageFile: request.coverage === null ? null : join(request.coverage, "lcov.info"), notes: [] };
}

function vitestPlan(request: PlanRequest): TestPlan {
  const program = findProgram(request.env, "vitest", request.dir) ?? "vitest";
  const argv = [program, "run", ...(request.only.length > 0 ? filesOf(request.only) : request.targets), "--reporter=junit", "--outputFile=" + request.report];
  if (request.only.length > 0) argv.push("-t", namesPattern(request.only));
  else if (request.filter !== null) argv.push("-t", request.filter);
  if (request.bail) argv.push("--bail=1");
  if (request.coverage !== null) argv.push("--coverage", "--coverage.reporter=lcov", "--coverage.reportsDirectory=" + request.coverage);
  return { framework: "vitest", argv, report: request.report, coverageFile: request.coverage === null ? null : join(request.coverage, "lcov.info"), notes: [] };
}

function jestPlan(request: PlanRequest): TestPlan {
  const program = findProgram(request.env, "jest", request.dir) ?? "jest";
  const argv = [program, ...(request.only.length > 0 ? filesOf(request.only) : request.targets), "--json", "--outputFile=" + request.report];
  const named = request.only.filter((item) => item.name !== JEST_FILE);
  if (named.length > 0) argv.push("-t", namesPattern(named));
  else if (request.only.length === 0 && request.filter !== null) argv.push("-t", request.filter);
  if (request.bail) argv.push("--bail");
  if (request.coverage !== null) argv.push("--coverage", "--coverageReporters=lcov", "--coverageDirectory=" + request.coverage);
  return { framework: "jest", argv, report: request.report, coverageFile: request.coverage === null ? null : join(request.coverage, "lcov.info"), notes: [] };
}

function pytestPlan(request: PlanRequest): TestPlan {
  const base = findProgram(request.env, "pytest") === null ? ["python3", "-m", "pytest"] : ["pytest"];
  const targets = request.only.length > 0 ? request.only.map(pytestNode) : request.targets;
  const argv = [...base, "-q", "--junitxml=" + request.report, "-o", "junit_family=xunit2", ...targets];
  if (request.only.length === 0 && request.filter !== null) argv.push("-k", request.filter);
  if (request.bail) argv.push("-x");
  if (request.coverage === null) return { framework: "pytest", argv, report: request.report, coverageFile: null, notes: [] };
  argv.push("--cov=.", "--cov-report=lcov:" + request.coverage);
  return { framework: "pytest", argv, report: request.report, coverageFile: request.coverage, notes: [], env: { COVERAGE_FILE: request.coverage + ".data" } };
}

/** To identyfikator węzła pytest odtworzony z pliku, klas i nazwy przypadku. */
function pytestNode(item: TestCase): string {
  const classes = item.group === "" ? [] : item.group.split(".");
  return [item.file, ...classes, item.name].join("::");
}

function goPlan(request: PlanRequest): TestPlan {
  const only = request.only;
  const packages = only.length > 0 ? [...new Set(only.map((item) => item.file))] : request.targets.length > 0 ? request.targets : ["./..."];
  const argv = ["go", "test", "-json"];
  const names = [...new Set(only.filter((item) => item.name !== GO_PACKAGE).map((item) => escapePattern(item.name.split("/")[0] ?? item.name)))];
  if (names.length > 0) argv.push("-run", "^(" + names.join("|") + ")$");
  else if (only.length === 0 && request.filter !== null) argv.push("-run", request.filter);
  if (request.bail) argv.push("-failfast");
  if (request.coverage !== null) argv.push("-coverprofile=" + request.coverage);
  return { framework: "go", argv: [...argv, ...packages], report: null, coverageFile: request.coverage, notes: [] };
}

function cargoPlan(request: PlanRequest): TestPlan {
  if (request.coverage !== null)
    return { framework: "cargo", argv: ["cargo", "llvm-cov", "--lcov", "--output-path", request.coverage], report: null, coverageFile: request.coverage, notes: [] };
  const argv = ["cargo", "test", ...request.targets];
  if (request.only.length > 0) argv.push("--", ...request.only.map((item) => item.name), "--exact");
  else if (request.filter !== null) argv.push(...(request.filter.startsWith("-") ? ["--", request.filter] : [request.filter]));
  return { framework: "cargo", argv, report: null, coverageFile: null, notes: request.bail ? ["cargo przerywa po pierwszym nieudanym celu samoczynnie"] : [] };
}

function plainPlan(request: PlanRequest): TestPlan {
  const notes: string[] = [];
  if (request.only.length > 0) notes.push("ten framework nie wybiera pojedynczych testów: ponowiono cały zakres");
  if (request.coverage !== null) notes.push("pomiar pokrycia niedostępny dla tego frameworka: podaj coverage_file");
  if (request.framework === "custom") return { framework: "custom", argv: commandLineArgv(request.command ?? "true"), report: null, coverageFile: null, notes };
  const argv = ["npm", "test", "--silent"];
  if (request.targets.length > 0) argv.push("--", ...request.targets);
  return { framework: "npm", argv, report: null, coverageFile: null, notes };
}

const PLANNERS: Record<FrameworkId, (request: PlanRequest) => TestPlan> = {
  bun: bunPlan,
  vitest: vitestPlan,
  jest: jestPlan,
  npm: plainPlan,
  pytest: pytestPlan,
  go: goPlan,
  cargo: cargoPlan,
  custom: plainPlan,
};

/** Buduje wiersz poleceń frameworka z raportem maszynowym zapisywanym w katalogu sesji. */
function buildPlan(request: PlanRequest): TestPlan {
  return PLANNERS[request.framework](request);
}

function decodeXml(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-fA-F]+);/g, (_match, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&#([0-9]+);/g, (_match, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function attributes(text: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const match of text.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) found[match[1] as string] = decodeXml(match[2] ?? match[3] ?? "");
  return found;
}

function uniqueId(base: string, used: Map<string, number>): string {
  const count = (used.get(base) ?? 0) + 1;
  used.set(base, count);
  return count === 1 ? base : base + "#" + String(count);
}

/** To plik testu pytest z nazwy klasy JUnit: najdłuższy przedrostek będący modułem na dysku. */
function pytestLocation(dir: string, classname: string): { file: string; group: string } {
  const parts = classname.split(".");
  for (let length = parts.length; length > 0; length -= 1) {
    const file = parts.slice(0, length).join("/") + ".py";
    if (existsSync(join(dir, file))) return { file, group: parts.slice(length).join(".") };
  }
  return { file: "", group: classname };
}

const JUNIT_TAG = /<(\/?)(testsuite|testcase|failure|error|skipped)\b((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;

/** Odmiana raportu JUnit: frameworki różnie zapisują plik i grupę przypadku. */
type JunitFlavor = "bun" | "vitest" | "pytest" | "generic";

interface JunitSuite {
  name: string;
  file: string;
}

interface JunitState {
  flavor: JunitFlavor;
  dir: string | null;
  cases: TestCase[];
  used: Map<string, number>;
  /** To otwarte elementy `testsuite` od zewnętrznego. */
  suites: JunitSuite[];
  current: TestCase | null;
}

function finishCase(state: JunitState): void {
  const current = state.current;
  if (current === null) return;
  current.id = uniqueId([current.file, current.group, current.name].join("::"), state.used);
  state.cases.push(current);
  state.current = null;
}

function suiteTag(state: JunitState, closing: boolean, selfClosing: boolean, fields: Record<string, string>): void {
  if (closing) state.suites.pop();
  else if (!selfClosing) state.suites.push({ name: fields["name"] ?? "", file: fields["file"] ?? state.suites[state.suites.length - 1]?.file ?? "" });
}

function caseTag(state: JunitState, closing: boolean, selfClosing: boolean, fields: Record<string, string>): void {
  finishCase(state);
  if (closing) return;
  state.current = junitCase(state, fields);
  if (selfClosing) finishCase(state);
}

/**
 * Czyta raport JUnit XML. Odmiana `bun` bierze grupę z zagnieżdżenia zestawów, `vitest` plik z nazwy
 * klasy i grupę z nazwy przypadku, a `pytest` odtwarza plik z nazwy klasy względem katalogu `dir`.
 */
function parseJunit(xml: string, dir: string | null = null, flavor: JunitFlavor = "generic"): TestCase[] {
  const state: JunitState = { flavor, dir, cases: [], used: new Map(), suites: [], current: null };
  for (const match of xml.matchAll(JUNIT_TAG)) {
    const closing = match[1] === "/";
    const tag = match[2] as string;
    const fields = attributes(match[3] ?? "");
    const selfClosing = match[4] === "/";
    if (tag === "testsuite") suiteTag(state, closing, selfClosing, fields);
    else if (tag === "testcase") caseTag(state, closing, selfClosing, fields);
    else if (state.current !== null && !closing) markCase(state.current, tag, fields, selfClosing ? "" : bodyAfter(xml, match, tag));
  }
  finishCase(state);
  return state.cases;
}

interface CasePlace {
  file: string;
  group: string;
  name: string;
}

/** Grupa przypadku bun: nazwy zestawów zagnieżdżonych bez zestawu pliku; nazwa klasy ma w tym raporcie odwrócony porządek. */
function bunPlace(place: CasePlace, suites: readonly JunitSuite[]): CasePlace {
  const groups = suites.filter((suite, index) => index > 0 || suite.name !== suite.file).map((suite) => suite.name);
  return groups.length === 0 ? place : { ...place, group: groups.join(" > ") };
}

/** Przypadek vitest: nazwa klasy jest plikiem, a nazwa niesie grupy rozdzielone znakiem `>`. */
function vitestPlace(place: CasePlace): CasePlace {
  const parts = place.name.split(" > ");
  return { file: place.file !== "" ? place.file : place.group, group: parts.slice(0, -1).join(" > "), name: parts[parts.length - 1] ?? place.name };
}

function junitPlace(state: JunitState, place: CasePlace): CasePlace {
  if (state.flavor === "bun") return bunPlace(place, state.suites);
  if (state.flavor === "vitest") return vitestPlace(place);
  if (place.file === "" && state.dir !== null && place.group !== "") return { ...place, ...pytestLocation(state.dir, place.group) };
  return place;
}

function junitCase(state: JunitState, fields: Record<string, string>): TestCase {
  const suiteFile = state.suites[state.suites.length - 1]?.file ?? "";
  const place = junitPlace(state, { file: fields["file"] ?? suiteFile, group: fields["classname"] ?? "", name: fields["name"] ?? "" });
  return { id: "", name: place.name, group: place.group, file: place.file, status: "pass", ms: Math.round(Number(fields["time"] ?? "0") * 1000 * 100) / 100, message: "" };
}

function bodyAfter(xml: string, match: RegExpMatchArray, tag: string): string {
  const from = (match.index ?? 0) + match[0].length;
  const to = xml.indexOf("</" + tag + ">", from);
  return to < 0 ? "" : decodeXml(xml.slice(from, to));
}

function markCase(current: TestCase, tag: string, fields: Record<string, string>, body: string): void {
  if (tag === "skipped") {
    if (current.status === "pass") current.status = "skip";
    return;
  }
  current.status = "fail";
  const text = body.trim() !== "" ? body.trim() : (fields["message"] ?? fields["type"] ?? "").trim();
  if (current.message === "") current.message = text;
}

interface GoEvent {
  Action?: string;
  Package?: string;
  ImportPath?: string;
  Test?: string;
  Elapsed?: number;
  Output?: string;
  FailedBuild?: string;
}

interface GoState {
  /** To wyjście przypadków pod kluczem `pakiet::test` oraz wyjście budowania pod kluczem `build::ścieżka`. */
  outputs: Map<string, string[]>;
  cases: Map<string, TestCase>;
}

const GO_PACKAGE = "(pakiet)";
const GO_NOISE = /^(?:=== (?:RUN|PAUSE|CONT|NAME)\b.*|--- (?:FAIL|PASS|SKIP): .*|FAIL|PASS)$/;

function goEvent(line: string): GoEvent | null {
  if (!line.startsWith("{")) return null;
  try {
    return JSON.parse(line) as GoEvent;
  } catch {
    return null;
  }
}

function goKey(event: GoEvent): string {
  return (event.Package ?? "") + "::" + (event.Test ?? "");
}

function goOutput(state: GoState, event: GoEvent): void {
  if (event.Output === undefined) return;
  const key = event.Action === "build-output" ? "build::" + (event.ImportPath ?? "") : event.Action === "output" ? goKey(event) : null;
  if (key !== null) state.outputs.set(key, [...(state.outputs.get(key) ?? []), event.Output]);
}

/** To treść awarii: błędy budowania pakietu i wyjście przypadku bez wierszy stanu przebiegu. */
function goFailure(state: GoState, event: GoEvent): string {
  const build = event.FailedBuild === undefined ? [] : (state.outputs.get("build::" + event.FailedBuild) ?? []);
  const lines = [...build, ...(state.outputs.get(goKey(event)) ?? [])].join("").split("\n");
  return lines.filter((line) => !GO_NOISE.test(line.trim())).join("\n").trim();
}

function goResult(state: GoState, event: GoEvent): void {
  const action = event.Action;
  if (action !== "pass" && action !== "fail" && action !== "skip") return;
  if (event.Test === undefined && action !== "fail") return;
  const key = goKey(event);
  state.cases.set(key, { id: key, name: event.Test ?? GO_PACKAGE, group: "", file: event.Package ?? "", status: action, ms: Math.round((event.Elapsed ?? 0) * 1000), message: action === "fail" ? goFailure(state, event) : "" });
}

/** To klucze przypadków mających podtesty. */
function goParents(cases: readonly TestCase[]): Set<string> {
  const parents = new Set<string>();
  for (const item of cases) {
    for (let cut = item.name.lastIndexOf("/"); cut > 0; cut = item.name.lastIndexOf("/", cut - 1)) parents.add(item.file + "::" + item.name.slice(0, cut));
  }
  return parents;
}

/**
 * Czyta strumień `go test -json`. Przypadki nadrzędne podtestów są pomijane, awaria pakietu zostaje
 * tylko wtedy, gdy nie wskazuje jej żaden przypadek (błąd budowania, panika poza testem).
 */
function parseGoJson(text: string): TestCase[] {
  const state: GoState = { outputs: new Map(), cases: new Map() };
  for (const line of text.split("\n")) {
    const event = goEvent(line);
    if (event === null) continue;
    goOutput(state, event);
    goResult(state, event);
  }
  const all = [...state.cases.values()];
  const parents = goParents(all);
  const failing = new Set(all.filter((item) => item.status === "fail" && item.name !== GO_PACKAGE).map((item) => item.file));
  return all.filter((item) => (item.name === GO_PACKAGE ? !failing.has(item.file) : !parents.has(item.id)));
}

/** Czyta tekstowe wyjście `cargo test`. */
function parseCargo(text: string): TestCase[] {
  const cases: TestCase[] = [];
  const used = new Map<string, number>();
  const blocks = new Map<string, string>();
  for (const match of text.matchAll(/^---- (\S+) stdout ----\n([\s\S]*?)(?=^---- |^failures:|^test result:)/gm)) blocks.set(match[1] as string, (match[2] ?? "").trim());
  for (const match of text.matchAll(/^test (\S+)(?: - [^\n]*?)? \.\.\. (ok|FAILED|ignored)/gm)) {
    const name = match[1] as string;
    const status: CaseStatus = match[2] === "ok" ? "pass" : match[2] === "FAILED" ? "fail" : "skip";
    cases.push({ id: uniqueId("::" + name, used), name, group: "", file: "", status, ms: 0, message: status === "fail" ? (blocks.get(name) ?? "") : "" });
  }
  return cases;
}

interface JestAssertion {
  fullName?: string;
  title?: string;
  ancestorTitles?: string[];
  status?: string;
  duration?: number | null;
  failureMessages?: string[];
}

interface JestSuite {
  name?: string;
  message?: string;
  assertionResults?: JestAssertion[];
}

const JEST_FILE = "(plik)";
const JEST_FRAME_NOISE = /^\s+at .*(?:node_modules\/|\(node:|<anonymous>\)$)/;

/** Treść awarii jest bez ramek stosu z katalogów zależności, ze ścieżkami względem katalogu projektu. */
function jestMessage(text: string, dir: string): string {
  const lines = text.split("\n").filter((line) => !JEST_FRAME_NOISE.test(line));
  return lines.join("\n").split(dir + "/").join("").trim();
}

function jestStatus(status: string | undefined): CaseStatus {
  if (status === "passed") return "pass";
  return status === "failed" ? "fail" : "skip";
}

/** Przypadki jednego pliku raportu jest; plik bez przypadków z komunikatem jest awarią całego pliku. */
function jestSuite(suite: JestSuite, dir: string, used: Map<string, number>): TestCase[] {
  const path = suite.name ?? "";
  const file = path.startsWith(dir + "/") ? path.slice(dir.length + 1) : path;
  const assertions = suite.assertionResults ?? [];
  const message = jestMessage(suite.message ?? "", dir);
  if (assertions.length === 0 && message !== "") return [{ id: uniqueId(file + "::::" + JEST_FILE, used), name: JEST_FILE, group: "", file, status: "fail", ms: 0, message }];
  return assertions.map((item) => {
    const group = (item.ancestorTitles ?? []).join(" > ");
    const name = item.title ?? item.fullName ?? "";
    return { id: uniqueId([file, group, name].join("::"), used), name, group, file, status: jestStatus(item.status), ms: item.duration ?? 0, message: jestMessage((item.failureMessages ?? []).join("\n"), dir) };
  });
}

/** Czyta raport `jest --json`. */
function parseJest(text: string, dir: string): TestCase[] {
  let report: { testResults?: JestSuite[] };
  try {
    report = JSON.parse(text) as { testResults?: JestSuite[] };
  } catch {
    return [];
  }
  const used = new Map<string, number>();
  return (report.testResults ?? []).flatMap((suite) => jestSuite(suite, dir, used));
}

/** Czyta wyjście tekstowe: TAP (`ok`, `not ok`) oraz wiersze `(pass)`, `(fail)`, `(skip)`. */
function parsePlain(text: string): TestCase[] {
  const cases: TestCase[] = [];
  const used = new Map<string, number>();
  const add = (name: string, status: CaseStatus, ms: number): void => {
    cases.push({ id: uniqueId("::" + name, used), name, group: "", file: "", status, ms, message: "" });
  };
  for (const line of text.split("\n")) {
    const tap = /^\s*(not ok|ok)\s+\d+\s*-?\s*(.*?)\s*(#\s*(skip|todo)\b.*)?$/i.exec(line);
    if (tap !== null) {
      add(tap[2] ?? "", tap[4] !== undefined ? "skip" : tap[1] === "ok" ? "pass" : "fail", 0);
      continue;
    }
    const marked = /^\((pass|fail|skip|todo)\)\s+(.*?)(?:\s+\[([0-9.]+)ms\])?$/.exec(line);
    if (marked !== null) add(marked[2] ?? "", marked[1] === "pass" ? "pass" : marked[1] === "fail" ? "fail" : "skip", Number(marked[3] ?? "0"));
  }
  return cases;
}

/** Zamienia wynik przebiegu na przypadki; pusta tablica oznacza, że liczniki nie są znane. */
function parseCases(framework: FrameworkId, dir: string, output: string, report: string | null): TestCase[] {
  if (framework === "go") return parseGoJson(output);
  if (framework === "cargo") return parseCargo(output);
  if (framework === "jest") return report === null ? [] : parseJest(report, dir);
  if (framework === "npm" || framework === "custom") return parsePlain(output);
  if (report === null) return parsePlain(output);
  return parseJunit(report, framework === "pytest" ? dir : null, framework as JunitFlavor);
}

export { FRAMEWORKS, detectFrameworks, buildPlan, parseCases, parseJunit, parseGoJson, parseCargo, parseJest, parsePlain, pytestNode, readPackage, hasAny };
export type { FrameworkId, CaseStatus, TestCase, PlanRequest, TestPlan, PackageManifest, JunitFlavor };

/*
 * (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
 * Licencja własnościowa Danaco Official; redystrybucja, modyfikacja i użycie poza warunkami licencji są zabronione.
 * Kontakt wsparcia: support@danaco-group.pl.
 * Koniec pliku.
 */

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
