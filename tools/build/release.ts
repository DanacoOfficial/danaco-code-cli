// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           tools/build/release.ts
// Responsibility:   strona wydawcy kanału aktualizacji Code CLI. Podnosi wersję semantyczną w plikach wersji, zbiera artefakty zbudowane dla wszystkich celów, wylicza ich sumy SHA-256, składa manifest wydania w formacie weryfikowanym przez sektor aktualizacji, podpisuje go kluczem Ed25519 ze składu poświadczeń sektora kryptografii oraz generuje notatki wydania z historii commitów w konwencji Conventional Commits.
// Dependencies:     config/group, crypto/index, update/index, node:child_process, node:fs.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { processEnvironment } from "@danaco-code-cli/config/environment.ts";
import { execFileSync } from "node:child_process";
import { createPublicKey } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { EnvSource } from "@danaco-code-cli/config/env.ts";
import { defineGroup, readGroup } from "@danaco-code-cli/config/group.ts";
import { createKeychain, fingerprintPublicKey, hashFile, resolveCryptoConfig } from "@danaco-code-cli/crypto/index.ts";
import type { Keychain } from "@danaco-code-cli/crypto/index.ts";
import { MANIFEST_PRODUCT, MANIFEST_SCHEMA_VERSION, compareVersions, parseVersion, signManifest } from "@danaco-code-cli/engine/update/index.ts";
import type { ReleaseManifest, UnsignedManifest } from "@danaco-code-cli/engine/update/index.ts";

const RELEASE = defineGroup("RELEASE", {
  REPO: { kind: "string", fallback: "DanacoGroup/danaco-code" },
  CHANNEL: { kind: "string", fallback: "stable" },
  DIST_DIR: { kind: "string", fallback: "dist" },
  OUT_DIR: { kind: "string", fallback: "dist/release" },
  BASE_URL: { kind: "optional" },
});

const EXIT_OK = 0;
const EXIT_USAGE = 2;
const EXIT_FAILED = 1;

const REPOSITORY = resolve(import.meta.dir, "..", "..");
const MANIFEST_FILE = "manifest.json";
const NOTES_FILE = "RELEASE_NOTES.md";
const ARTIFACT_PATTERN = /^danaco-code-(linux|darwin|windows)-(x64|arm64)(\.exe)?$/;

type BumpLevel = "major" | "minor" | "patch";

/** Błąd procesu wydawniczego z komunikatem przeznaczonym dla operatora. */
class ReleaseError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ReleaseError";
  }
}

/** Wykonawca poleceń zewnętrznych; wstrzykiwalny na potrzeby kontroli środowiska. */
type Runner = (command: string, args: readonly string[], cwd: string) => string;

const defaultRunner: Runner = (command, args, cwd) =>
  execFileSync(command, [...args], { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

/** Commit z historii repozytorium w postaci surowej. */
interface CommitInfo {
  hash: string;
  subject: string;
  body: string;
}

/** Commit rozłożony według konwencji Conventional Commits. */
interface ParsedCommit {
  hash: string;
  type: string | undefined;
  scope: string | undefined;
  breaking: boolean;
  description: string;
}

/** Artefakt wydania znaleziony w katalogu budowy wraz z sumą kontrolną. */
interface ArtifactFile {
  name: string;
  path: string;
  target: string;
  sha256: string;
  size: number;
}

/**
 * Podnosi wersję semantyczną o wskazany poziom. Wersja wstępna i metadane budowy są odrzucane,
 * a młodsze składowe zerowane.
 *
 * @param current Wersja bieżąca.
 * @param level Poziom podniesienia: `major`, `minor` albo `patch`.
 * @returns Nowa wersja w postaci `MAJOR.MINOR.PATCH`.
 * @throws {@link ReleaseError} Gdy wersja bieżąca nie jest poprawną wersją semantyczną.
 */
function bumpVersion(current: string, level: BumpLevel): string {
  const parsed = parseVersion(current);
  if (parsed === undefined) throw new ReleaseError(`wersja bieżąca nie jest wersją semantyczną: ${current}`);
  if (level === "major") return `${parsed.major + 1}.0.0`;
  if (level === "minor") return `${parsed.major}.${parsed.minor + 1}.0`;
  return `${parsed.major}.${parsed.minor}.${parsed.patch + 1}`;
}

/**
 * Rozkłada commit według konwencji Conventional Commits. Commit niezgodny z konwencją otrzymuje
 * nieokreślony typ, a jego opis jest całym tematem.
 *
 * @param commit Commit z historii repozytorium.
 * @returns Commit rozłożony na typ, zakres, znacznik zmiany niezgodnej wstecz i opis.
 */
function parseCommit(commit: CommitInfo): ParsedCommit {
  const matched = /^([a-z]+)(?:\(([^)]*)\))?(!)?:\s*(.+)$/.exec(commit.subject.trim());
  const footerBreaking = /^BREAKING[ -]CHANGE:/m.test(commit.body);
  if (matched === null) {
    return { hash: commit.hash, type: undefined, scope: undefined, breaking: footerBreaking, description: commit.subject.trim() };
  }
  return {
    hash: commit.hash,
    type: matched[1],
    scope: matched[2] === undefined || matched[2] === "" ? undefined : matched[2],
    breaking: matched[3] === "!" || footerBreaking,
    description: (matched[4] ?? "").trim(),
  };
}

/**
 * Wskazuje poziom podniesienia wersji wynikający z historii: zmiana niezgodna wstecz daje
 * `major`, nowa funkcja `minor`, pozostałe zmiany `patch`.
 *
 * @param commits Commity wydania rozłożone według konwencji.
 * @returns Zalecany poziom podniesienia wersji.
 */
function suggestLevel(commits: readonly ParsedCommit[]): BumpLevel {
  if (commits.some((commit) => commit.breaking)) return "major";
  if (commits.some((commit) => commit.type === "feat")) return "minor";
  return "patch";
}

/**
 * Wyznacza wersję następną na podstawie specyfikacji operatora: poziomu podniesienia, wartości
 * `auto` (poziom wynika z historii) albo jawnej wersji, która musi być nowsza od bieżącej.
 *
 * @param current Wersja bieżąca.
 * @param spec Specyfikacja: `major`, `minor`, `patch`, `auto` albo jawna wersja semantyczna.
 * @param commits Commity wydania, używane dla wartości `auto`.
 * @returns Wersja następna.
 * @throws {@link ReleaseError} Gdy specyfikacja jest nieprawidłowa albo jawna wersja nie jest nowsza.
 */
function resolveNextVersion(current: string, spec: string, commits: readonly ParsedCommit[] = []): string {
  if (spec === "major" || spec === "minor" || spec === "patch") return bumpVersion(current, spec);
  if (spec === "auto") return bumpVersion(current, suggestLevel(commits));
  if (parseVersion(spec) === undefined) throw new ReleaseError(`nieprawidłowa specyfikacja wersji: ${spec}`);
  if (compareVersions(spec, current) <= 0) throw new ReleaseError(`wersja ${spec} nie jest nowsza od bieżącej ${current}`);
  return spec;
}

const SECTION_TITLES: ReadonlyArray<readonly [string, string]> = [
  ["feat", "Nowe funkcje"],
  ["fix", "Poprawki błędów"],
  ["perf", "Wydajność"],
  ["refactor", "Refaktoryzacja"],
  ["docs", "Dokumentacja"],
  ["test", "Testy"],
  ["build", "Budowanie"],
  ["ci", "Integracja ciągła"],
  ["style", "Styl kodu"],
  ["chore", "Prace porządkowe"],
  ["revert", "Wycofania"],
];

function noteLine(commit: ParsedCommit): string {
  const scope = commit.scope === undefined ? "" : `**${commit.scope}:** `;
  return `- ${scope}${commit.description} (${commit.hash.slice(0, 7)})`;
}

/**
 * Generuje notatki wydania w formacie Markdown z commitów wydania. Sekcje są ustawione w stałej
 * kolejności, a wpisy zachowują kolejność historii, więc wynik zależy wyłącznie od danych wejściowych.
 * Commity wydawnicze (zakres `release`) są pomijane.
 *
 * @param version Wersja wydania.
 * @param commits Commity wydania w kolejności od najnowszego.
 * @returns Notatki wydania zakończone znakiem nowego wiersza.
 */
function generateReleaseNotes(version: string, commits: readonly ParsedCommit[]): string {
  const relevant = commits.filter((commit) => commit.scope !== "release");
  const lines: string[] = [`# Danaco Code ${version}`, ""];
  const breaking = relevant.filter((commit) => commit.breaking);
  if (breaking.length > 0) lines.push("## Zmiany niezgodne wstecz", "", ...breaking.map(noteLine), "");
  for (const [type, title] of SECTION_TITLES) {
    const group = relevant.filter((commit) => commit.type === type);
    if (group.length > 0) lines.push(`## ${title}`, "", ...group.map(noteLine), "");
  }
  const known = new Set(SECTION_TITLES.map(([type]) => type));
  const others = relevant.filter((commit) => commit.type === undefined || !known.has(commit.type));
  if (others.length > 0) lines.push("## Inne zmiany", "", ...others.map(noteLine), "");
  if (relevant.length === 0) lines.push("Wydanie nie zawiera zmian w historii commitów.", "");
  return `${lines.join("\n").trimEnd()}\n`;
}

/**
 * Odczytuje commity z zakresu historii.
 *
 * @param runner Wykonawca poleceń.
 * @param cwd Katalog repozytorium.
 * @param range Zakres historii, na przykład `v1.0.0..HEAD`; pusty oznacza całą historię.
 * @returns Commity w kolejności od najnowszego.
 */
function readCommits(runner: Runner, cwd: string, range: string): CommitInfo[] {
  const args = ["log", "--format=%H%x1f%s%x1f%b%x1e"];
  if (range !== "") args.push(range);
  return runner("git", args, cwd)
    .split("\x1e")
    .map((record) => record.replace(/^\n/, ""))
    .filter((record) => record.trim() !== "")
    .map((record) => {
      const [hash = "", subject = "", body = ""] = record.split("\x1f");
      return { hash: hash.trim(), subject, body };
    });
}

/**
 * Wyznacza zakres historii dla notatek: od najnowszego znacznika wydania innego niż wydawane do
 * bieżącego commita; bez znaczników zakres obejmuje całą historię.
 *
 * @param runner Wykonawca poleceń.
 * @param cwd Katalog repozytorium.
 * @param version Wersja wydawana, której znacznik jest pomijany.
 * @returns Zakres historii albo pusty tekst dla całej historii.
 */
function resolveRange(runner: Runner, cwd: string, version: string): string {
  const tags = runner("git", ["tag", "--list", "v*", "--sort=-v:refname"], cwd)
    .split("\n")
    .map((tag) => tag.trim())
    .filter((tag) => tag !== "" && tag !== `v${version}`);
  const previous = tags[0];
  return previous === undefined ? "" : `${previous}..HEAD`;
}

/**
 * Wpisuje wersję do plików wersji produktu: manifestu pakietu oraz stałej wersji wejścia
 * wiersza poleceń, o ile stała występuje. Formatowanie plików pozostaje bez zmian.
 *
 * @param root Katalog główny repozytorium.
 * @param version Nowa wersja.
 * @returns Nazwy zmienionych plików względem katalogu głównego.
 * @throws {@link ReleaseError} Gdy manifest pakietu nie zawiera pola wersji.
 */
function applyVersion(root: string, version: string): string[] {
  const changed: string[] = [];
  const packagePath = join(root, "package.json");
  const packageText = readFileSync(packagePath, "utf8");
  const nextPackage = packageText.replace(/("version"\s*:\s*")[^"]*(")/, `$1${version}$2`);
  if (nextPackage === packageText && !packageText.includes(`"version": "${version}"`)) {
    throw new ReleaseError("manifest pakietu nie zawiera pola wersji");
  }
  if (nextPackage !== packageText) {
    writeFileSync(packagePath, nextPackage);
    changed.push("package.json");
  }
  const entryPath = join(root, "apps", "cli", "src", "cli.ts");
  if (existsSync(entryPath)) {
    const entryText = readFileSync(entryPath, "utf8");
    const nextEntry = entryText.replace(/(const VERSION = ")[^"]*(")/, `$1${version}$2`);
    if (nextEntry !== entryText) {
      writeFileSync(entryPath, nextEntry);
      changed.push("apps/cli/src/cli.ts");
    }
  }
  return changed;
}

/**
 * Zbiera artefakty wydania z katalogu budowy i wylicza ich sumy SHA-256. Rozpoznawane są pliki
 * o nazwie `danaco-code-<system>-<architektura>` z rozszerzeniem `.exe` dla systemu Windows.
 *
 * @param distDirectory Katalog z artefaktami budowy.
 * @returns Artefakty uporządkowane według nazwy celu.
 * @throws {@link ReleaseError} Gdy katalog nie istnieje albo nie zawiera żadnego artefaktu.
 */
async function collectArtifacts(distDirectory: string): Promise<ArtifactFile[]> {
  if (!existsSync(distDirectory)) throw new ReleaseError(`brak katalogu artefaktów: ${distDirectory}`);
  const artifacts: ArtifactFile[] = [];
  for (const name of readdirSync(distDirectory).sort()) {
    const matched = ARTIFACT_PATTERN.exec(name);
    if (matched === null) continue;
    const path = join(distDirectory, name);
    const size = statSync(path).size;
    artifacts.push({ name, path, target: `${matched[1]}-${matched[2]}`, sha256: await hashFile(path, "sha256"), size });
  }
  if (artifacts.length === 0) throw new ReleaseError(`katalog ${distDirectory} nie zawiera artefaktów wydania`);
  return artifacts.sort((left, right) => (left.target < right.target ? -1 : left.target > right.target ? 1 : 0));
}

/** Parametry składania manifestu wydania. */
interface ManifestInput {
  version: string;
  channel: string;
  artifacts: readonly ArtifactFile[];
  publishedAt?: string | undefined;
  notes?: string | undefined;
  baseUrl?: string | undefined;
}

/**
 * Składa manifest wydania bez podpisu. Adresy artefaktów są względne wobec adresu manifestu,
 * o ile nie podano adresu bazowego. Wynik zależy wyłącznie od parametrów, więc jest powtarzalny.
 *
 * @param input Wersja, kanał, artefakty oraz opcjonalnie data publikacji, notatki i adres bazowy.
 * @returns Manifest w formacie weryfikowanym przez sektor aktualizacji.
 */
function buildUnsignedManifest(input: ManifestInput): UnsignedManifest {
  const base = input.baseUrl === undefined ? "" : `${input.baseUrl.replace(/\/+$/, "")}/`;
  const artifacts: UnsignedManifest["artifacts"] = {};
  for (const artifact of input.artifacts) {
    artifacts[artifact.target] = { url: `${base}${artifact.name}`, sha256: artifact.sha256, size: artifact.size };
  }
  const manifest: UnsignedManifest = {
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    product: MANIFEST_PRODUCT,
    channel: input.channel,
    version: input.version,
    artifacts,
  };
  if (input.publishedAt !== undefined) manifest.publishedAt = input.publishedAt;
  if (input.notes !== undefined) manifest.notes = input.notes;
  return manifest;
}

/**
 * Podpisuje manifest kluczem Ed25519 pobranym ze składu poświadczeń. Odcisk klucza w manifeście
 * jest odciskiem klucza publicznego wyprowadzonego z klucza prywatnego.
 *
 * @param manifest Manifest bez podpisu.
 * @param keychain Skład poświadczeń sektora kryptografii.
 * @param signKeyId Nazwa wpisu klucza podpisu w składzie poświadczeń.
 * @returns Manifest z podpisem.
 * @throws {@link ReleaseError} Gdy skład nie zawiera klucza podpisu.
 */
async function signReleaseManifest(manifest: UnsignedManifest, keychain: Keychain, signKeyId: string): Promise<ReleaseManifest> {
  const privateKeyPem = await keychain.get(signKeyId);
  if (privateKeyPem === undefined) throw new ReleaseError(`skład poświadczeń nie zawiera klucza podpisu: ${signKeyId}`);
  const keyId = fingerprintPublicKey(createPublicKey(privateKeyPem));
  return signManifest(manifest, privateKeyPem, keyId);
}

/** Zapisuje manifest i notatki w katalogu wyjściowym; zwraca ścieżki zapisanych plików. */
function writeReleaseFiles(outDirectory: string, manifest: ReleaseManifest, notes: string): { manifestPath: string; notesPath: string } {
  mkdirSync(outDirectory, { recursive: true });
  const manifestPath = join(outDirectory, MANIFEST_FILE);
  const notesPath = join(outDirectory, NOTES_FILE);
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(notesPath, notes);
  return { manifestPath, notesPath };
}

/** Zależności procesu wydawniczego wstrzykiwane w celu kontroli środowiska. */
interface ReleaseDeps {
  runner: Runner;
  keychain: Keychain;
  signKeyId: string;
  root: string;
  write: (text: string) => void;
}

/** Opcje wiersza poleceń procesu wydawniczego. */
interface ReleaseOptions {
  dist: string;
  out: string;
  channel: string;
  baseUrl: string | undefined;
  repo: string;
  publish: boolean;
  dryRun: boolean;
  help: boolean;
}

/**
 * Rozkłada argumenty wiersza poleceń procesu wydawniczego.
 *
 * @param argv Argumenty bez nazw programu i skryptu.
 * @param env Zmienne środowiskowe dostarczające wartości domyślne.
 * @returns Opcje procesu wydawniczego.
 * @throws {@link ReleaseError} Gdy argument jest nieznany albo brakuje jego wartości.
 */
function parseOptions(argv: readonly string[], env: EnvSource): ReleaseOptions {
  const defaults = readGroup(RELEASE, env);
  const options: ReleaseOptions = {
    dist: defaults.DIST_DIR,
    out: defaults.OUT_DIR,
    channel: defaults.CHANNEL,
    baseUrl: defaults.BASE_URL,
    repo: defaults.REPO,
    publish: false,
    dryRun: false,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index] ?? "";
    const value = (): string => {
      index += 1;
      const next = argv[index];
      if (next === undefined) throw new ReleaseError(`brak wartości argumentu ${argument}`);
      return next;
    };
    if (argument === "--dist") options.dist = value();
    else if (argument === "--out") options.out = value();
    else if (argument === "--channel") options.channel = value();
    else if (argument === "--base-url") options.baseUrl = value();
    else if (argument === "--repo") options.repo = value();
    else if (argument === "--publish") options.publish = true;
    else if (argument === "--dry-run") options.dryRun = true;
    else if (argument === "--help" || argument === "-h") options.help = true;
    else throw new ReleaseError(`nieznany argument: ${argument}`);
  }
  if (options.publish && options.dryRun) throw new ReleaseError("nieznany układ argumentów: --publish wyklucza --dry-run");
  return options;
}

const USAGE = [
  "Użycie:",
  "  bun tools/build/release.ts bump <major|minor|patch|auto|wersja>",
  "  bun tools/build/release.ts [--dist <katalog>] [--out <katalog>] [--channel <kanał>] [--base-url <adres>]",
  "                         [--repo <właściciel/repozytorium>] [--dry-run | --publish]",
  "",
  "Polecenie bump wpisuje nową wersję do plików wersji. Bez polecenia skrypt zbiera artefakty z katalogu",
  "budowy, składa i podpisuje manifest wydania oraz generuje notatki wydania w katalogu wyjściowym.",
  "Domyślnie działa w trybie próbnym: nie publikuje niczego i wypisuje polecenie publikacji. Wydanie",
  "GitHub powstaje wyłącznie po jawnej fladze --publish.",
].join("\n");

function readPackageVersion(root: string): string {
  const parsed = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version?: unknown };
  if (typeof parsed.version !== "string") throw new ReleaseError("manifest pakietu nie zawiera pola wersji");
  return parsed.version;
}

/** Wynik przygotowania wydania: pliki wydania i dane do publikacji. */
interface PreparedRelease {
  version: string;
  commit: string;
  manifest: ReleaseManifest;
  notes: string;
  manifestPath: string;
  notesPath: string;
  artifacts: ArtifactFile[];
}

/**
 * Przygotowuje wydanie bieżącej wersji: zbiera artefakty, generuje notatki z historii, składa i
 * podpisuje manifest oraz zapisuje pliki wydania w katalogu wyjściowym.
 *
 * @param options Opcje wiersza poleceń.
 * @param deps Zależności procesu wydawniczego.
 * @returns Przygotowane wydanie.
 * @throws {@link ReleaseError} Gdy brakuje artefaktów albo klucza podpisu.
 */
async function prepareRelease(options: ReleaseOptions, deps: ReleaseDeps): Promise<PreparedRelease> {
  const version = readPackageVersion(deps.root);
  const artifacts = await collectArtifacts(resolve(deps.root, options.dist));
  const range = resolveRange(deps.runner, deps.root, version);
  const commits = readCommits(deps.runner, deps.root, range).map(parseCommit);
  const notes = generateReleaseNotes(version, commits);
  const commit = deps.runner("git", ["rev-parse", "HEAD"], deps.root).trim();
  const publishedAt = deps.runner("git", ["log", "-1", "--format=%cI"], deps.root).trim();
  const unsigned = buildUnsignedManifest({ version, channel: options.channel, artifacts, publishedAt, notes, baseUrl: options.baseUrl });
  const manifest = await signReleaseManifest(unsigned, deps.keychain, deps.signKeyId);
  const files = writeReleaseFiles(resolve(deps.root, options.out), manifest, notes);
  return { version, commit, manifest, notes, ...files, artifacts };
}

/**
 * Buduje argumenty polecenia `gh release create` dla przygotowanego wydania. Znacznik wydania
 * powstaje z wersji i wskazuje commit, z którego zbudowano artefakty. Wydanie stabilne, nie będące
 * wersją wstępną, jest oznaczane jako najnowsze, ponieważ adres manifestu w wariancie „latest”
 * serwisu wydań wskazuje plik manifestu najnowszego wydania.
 *
 * @param prepared Przygotowane wydanie.
 * @param options Opcje procesu wydawniczego.
 * @returns Argumenty polecenia `gh`.
 */
function buildPublishArguments(prepared: PreparedRelease, options: ReleaseOptions): string[] {
  const prerelease = (parseVersion(prepared.version)?.prerelease.length ?? 0) > 0;
  const latest = options.channel === "stable" && !prerelease;
  return [
    "release",
    "create",
    `v${prepared.version}`,
    "--repo",
    options.repo,
    "--title",
    `Danaco Code ${prepared.version}`,
    "--notes-file",
    prepared.notesPath,
    "--target",
    prepared.commit,
    ...(prerelease ? ["--prerelease"] : []),
    `--latest=${latest ? "true" : "false"}`,
    ...prepared.artifacts.map((artifact) => artifact.path),
    prepared.manifestPath,
  ];
}

function succeeds(runner: Runner, command: string, args: readonly string[], cwd: string): boolean {
  try {
    runner(command, args, cwd);
    return true;
  } catch {
    return false;
  }
}

/**
 * Sprawdza warunki publikacji: czyste drzewo robocze, commit obecny w repozytorium zdalnym oraz
 * brak istniejącego wydania o tym znaczniku.
 *
 * @param prepared Przygotowane wydanie.
 * @param options Opcje procesu wydawniczego.
 * @param deps Zależności procesu wydawniczego.
 * @throws {@link ReleaseError} Gdy którykolwiek warunek nie jest spełniony.
 */
function assertPublishable(prepared: PreparedRelease, options: ReleaseOptions, deps: ReleaseDeps): void {
  if (deps.runner("git", ["status", "--porcelain", "--untracked-files=no"], deps.root).trim() !== "") {
    throw new ReleaseError("drzewo robocze zawiera niezatwierdzone zmiany; zatwierdź je przed publikacją");
  }
  if (deps.runner("git", ["branch", "--remote", "--contains", prepared.commit], deps.root).trim() === "") {
    throw new ReleaseError("commit wydania nie jest wypchnięty do repozytorium zdalnego");
  }
  if (succeeds(deps.runner, "gh", ["release", "view", `v${prepared.version}`, "--repo", options.repo], deps.root)) {
    throw new ReleaseError(`wydanie v${prepared.version} już istnieje w repozytorium ${options.repo}`);
  }
}

/**
 * Publikuje wydanie GitHub z artefaktami i podpisanym manifestem. Tryb próbny nie wykonuje żadnej
 * czynności zdalnej i wypisuje polecenie, które zostałoby uruchomione.
 *
 * @param prepared Przygotowane wydanie.
 * @param options Opcje procesu wydawniczego; publikacja wymaga ustawionej flagi `publish`.
 * @param deps Zależności procesu wydawniczego.
 * @returns Argumenty polecenia `gh`, wykonanego albo zaplanowanego.
 * @throws {@link ReleaseError} Gdy warunki publikacji nie są spełnione albo polecenie `gh` się nie powiedzie.
 */
function publishRelease(prepared: PreparedRelease, options: ReleaseOptions, deps: ReleaseDeps): string[] {
  const args = buildPublishArguments(prepared, options);
  if (!options.publish) {
    deps.write(`Tryb próbny: wydanie nie zostało opublikowane. Polecenie publikacji:\ngh ${args.join(" ")}\n`);
    return args;
  }
  assertPublishable(prepared, options, deps);
  try {
    deps.write(deps.runner("gh", args, deps.root));
  } catch (cause) {
    throw new ReleaseError(`publikacja wydania nie powiodła się: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
  }
  deps.write(`Opublikowano wydanie v${prepared.version} w repozytorium ${options.repo}\n`);
  return args;
}

/**
 * Punkt wejścia skryptu: polecenie `bump` podnosi wersję, a wywołanie bez polecenia przygotowuje
 * wydanie bieżącej wersji i, w trybie próbnym (domyślnym) albo po fladze `--publish`, planuje lub
 * wykonuje jego publikację.
 *
 * @param argv Argumenty bez nazw programu i skryptu.
 * @param env Zmienne środowiskowe.
 * @param deps Zależności; domyślnie środowisko procesu.
 * @returns Kod zakończenia procesu.
 */
async function main(argv: readonly string[], env: EnvSource = processEnvironment(), deps?: Partial<ReleaseDeps>): Promise<number> {
  const write = deps?.write ?? ((text: string) => void process.stdout.write(text));
  const root = deps?.root ?? REPOSITORY;
  const runner = deps?.runner ?? defaultRunner;
  try {
    if (argv[0] === "bump") {
      const spec = argv[1];
      if (spec === undefined) throw new ReleaseError("brak specyfikacji wersji dla polecenia bump");
      const current = readPackageVersion(root);
      const commits = spec === "auto" ? readCommits(runner, root, resolveRange(runner, root, current)).map(parseCommit) : [];
      const next = resolveNextVersion(current, spec, commits);
      const changed = applyVersion(root, next);
      write(`Wersja ${current} -> ${next}; zmienione pliki: ${changed.join(", ")}\n`);
      return EXIT_OK;
    }
    const options = parseOptions(argv, env);
    if (options.help) {
      write(`${USAGE}\n`);
      return EXIT_OK;
    }
    const cryptoConfig = resolveCryptoConfig(env);
    if (cryptoConfig.signKeyId === undefined && deps?.signKeyId === undefined) {
      throw new ReleaseError("nie skonfigurowano klucza podpisu: ustaw DANACO_CODE_CLI_CRYPTO_SIGN_KEY_ID");
    }
    const full: ReleaseDeps = {
      runner,
      keychain: deps?.keychain ?? createKeychain(cryptoConfig),
      signKeyId: deps?.signKeyId ?? (cryptoConfig.signKeyId as string),
      root,
      write,
    };
    const prepared = await prepareRelease(options, full);
    write(`Wydanie ${prepared.version} (kanał ${options.channel}): ${prepared.artifacts.length} artefaktów\n`);
    write(`Manifest: ${prepared.manifestPath}\nNotatki: ${prepared.notesPath}\n`);
    publishRelease(prepared, options, full);
    return EXIT_OK;
  } catch (error) {
    if (error instanceof ReleaseError) {
      write(`${error.message}\n`);
      return error.message.startsWith("nieznany") || error.message.startsWith("brak") ? EXIT_USAGE : EXIT_FAILED;
    }
    throw error;
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));

export {
  RELEASE,
  ReleaseError,
  EXIT_OK,
  EXIT_USAGE,
  EXIT_FAILED,
  MANIFEST_FILE,
  NOTES_FILE,
  bumpVersion,
  suggestLevel,
  resolveNextVersion,
  parseCommit,
  generateReleaseNotes,
  readCommits,
  resolveRange,
  applyVersion,
  collectArtifacts,
  buildUnsignedManifest,
  signReleaseManifest,
  prepareRelease,
  buildPublishArguments,
  assertPublishable,
  publishRelease,
  parseOptions,
  main,
};
export type { ReleaseDeps, ReleaseOptions, PreparedRelease, ArtifactFile, CommitInfo, ParsedCommit, Runner, BumpLevel };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
