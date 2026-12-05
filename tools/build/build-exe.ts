// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           tools/build/build-exe.ts
// Responsibility:   Buduje kompletny artefakt Code CLI per platforma (bun --compile) — cała logika i narzędzia w środku. Przed kompilacją generuje moduł kopii wbudowanych zasobów (prompty, skille, przewodniki, wykazy) oraz manifest komponentów. Każdy plik wykonywalny zawiera wyłącznie małe komponenty wspólne dla wszystkich systemów, czyli odczyt PDF i dane Tesseract.js. Biblioteki natywne, program ripgrep i modele są dociągane w paczkach z punktu dystrybucji przy pierwszym uruchomieniu pliku; paczki przygotowuje skrypt build-distribution.ts. Przy każdym uruchomieniu Code CLI sprawdza komponenty w katalogu komponentów produktu i przywraca brakujące albo uszkodzone.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { processEnvironment } from "@danaco-code-cli/config/environment.ts";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { componentTargetOfBun } from "@danaco-code-cli/engine/components/target.ts";
import type { ComponentTarget } from "@danaco-code-cli/engine/components/target.ts";
import { describeArtifact, writeChecksums } from "./build-artifacts.ts";
import type { ArtifactReport } from "./build-artifacts.ts";
import { embeddedSources, stageComponents, writeEmbeddingEntry, writeManifest } from "./build-components.ts";
import type { StagedComponents } from "./build-components.ts";
import { OUTPUT_RELATIVE_PATH, generateModule } from "./embed-resources.ts";

interface BuildTarget {
  bunTarget: string;
  outputFile: string;
}

interface BuildPlan {
  entry: string;
  outputDirectory: string;
  targets: BuildTarget[];
  dryRun: boolean;
}

const REPOSITORY = resolve(import.meta.dir, "..", "..");
const ENTRY_VARIABLE = "DANACO_CODE_CLI_BUILD_ENTRY";
const OUTPUT_DIR_VARIABLE = "DANACO_CODE_CLI_BUILD_OUTPUT_DIR";
const TARGETS_VARIABLE = "DANACO_CODE_CLI_BUILD_TARGETS";
/** Stała zawiera nazwę zmiennej budowy z kluczem publicznym Danaco, który budowa wpisuje do pliku wykonywalnego. */
const PUBLIC_KEY_VARIABLE = "DANACO_CODE_CLI_BUILD_COMPONENTS_KEY";
const DEFAULT_ENTRY = "apps/cli/src/cli.ts";
const DEFAULT_OUTPUT_DIRECTORY = "dist";
const OUTPUT_PREFIX = "danaco-code";

const DEFAULT_TARGETS: readonly string[] = [
  "bun-linux-x64",
  "bun-linux-arm64",
  "bun-windows-x64",
  "bun-darwin-x64",
  "bun-darwin-arm64",
];

function env(name: string): string | undefined {
  const value = processEnvironment()[name];
  return value === undefined || value === "" ? undefined : value;
}

function outputFileFor(bunTarget: string): string {
  const suffix = bunTarget.includes("windows") ? ".exe" : "";
  return `${OUTPUT_PREFIX}-${bunTarget.replace(/^bun-/, "")}${suffix}`;
}

/** Funkcja zwraca cel kompilacji odpowiadający systemowi i architekturze hosta budowy. */
function hostTarget(): string {
  const system = process.platform === "win32" ? "windows" : process.platform;
  return `bun-${system}-${process.arch}`;
}

/**
 * Wyznacza cele kompilacji. Zmienna DANACO_CODE_CLI_BUILD_TARGETS ma pierwszeństwo; przełącznik `--all`
 * wybiera wszystkie obsługiwane cele; bez nich budowany jest wyłącznie cel hosta.
 */
function resolveTargets(all: boolean): string[] {
  const configured = env(TARGETS_VARIABLE);
  if (configured !== undefined) {
    return configured
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
  }
  return all ? [...DEFAULT_TARGETS] : [hostTarget()];
}

function buildPlan(argv: string[]): BuildPlan {
  const dryRun = argv.includes("--dry-run") || argv.includes("--list");
  const targets = resolveTargets(argv.includes("--all")).map((bunTarget) => ({ bunTarget, outputFile: outputFileFor(bunTarget) }));
  return {
    entry: env(ENTRY_VARIABLE) ?? DEFAULT_ENTRY,
    outputDirectory: env(OUTPUT_DIR_VARIABLE) ?? DEFAULT_OUTPUT_DIRECTORY,
    targets,
    dryRun,
  };
}

/**
 * Lista zawiera dodatkowe punkty wejścia kompilacji, którymi są pliki wątków roboczych. Bun osadza je
 * w pliku wykonywalnym pod ścieżką względną do korzenia repozytorium (opcja `--root`), z rozszerzeniem
 * `.js`. Moduł odczytu PDF wyznacza tę ścieżkę w czasie działania, więc wątek roboczy działa zarówno ze
 * źródeł, jak i ze skompilowanego pliku.
 */
const WORKER_ENTRIES: readonly string[] = ["packages/engine/src/tools/native/media/backends/pdf-worker.ts"];

/** Funkcja zwraca ścieżkę punktu wejścia osadzającego komponenty, względem korzenia repozytorium. */
function embeddingEntryPath(target: ComponentTarget): string {
  return join("build", "entries", target, "entry.ts");
}

/**
 * Funkcja zwraca polecenie kompilacji jednego celu. Opcja `--compile-autoload-package-json` jest
 * konieczna, ponieważ bez niej skompilowany plik wykonywalny nie czyta plików package.json bibliotek
 * z katalogu komponentów i nie rozwiązuje nazw pakietów, a to uniemożliwia ładowanie bibliotek i ich wątków roboczych.
 */
function commandFor(plan: BuildPlan, target: BuildTarget, entry: string): string[] {
  return [
    "build",
    "--compile",
    "--compile-autoload-package-json",
    `--target=${target.bunTarget}`,
    "--root",
    ".",
    entry,
    ...WORKER_ENTRIES,
    "--outfile",
    join(plan.outputDirectory, target.outputFile),
  ];
}

/** Generuje moduł kopii wbudowanych zasobów; plik jest nadpisywany tylko wtedy, gdy jego treść ulega zmianie. */
function embedResources(): void {
  const output = join(REPOSITORY, OUTPUT_RELATIVE_PATH);
  const generated = generateModule(join(REPOSITORY, "packages", "engine", "src"));
  let current: string | undefined;
  try {
    current = readFileSync(output, "utf8");
  } catch {
    current = undefined;
  }
  if (current !== generated.source) {
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, generated.source);
  }
  process.stdout.write(`embed-resources: ${generated.textCount + generated.binaryCount} zasobów wbudowanych\n`);
}

function componentTargetOf(target: BuildTarget): ComponentTarget {
  const found = componentTargetOfBun(target.bunTarget);
  if (found === undefined) throw new Error(`cel kompilacji ${target.bunTarget} nie ma zestawu komponentów`);
  return found;
}

/** Interfejs opisuje wynik budowy: zebrane komponenty oraz raporty zbudowanych plików wykonywalnych. */
interface BuildResult {
  readonly staged: StagedComponents | undefined;
  readonly reports: readonly ArtifactReport[];
}

async function runPlan(plan: BuildPlan): Promise<BuildResult> {
  if (plan.dryRun) {
    for (const target of plan.targets) process.stdout.write(`bun ${commandFor(plan, target, embeddingEntryPath(componentTargetOf(target))).join(" ")}\n`);
    return { staged: undefined, reports: [] };
  }
  embedResources();
  const componentTargets = plan.targets.map(componentTargetOf);
  const staged = await stageComponents(componentTargets);
  writeManifest(staged.manifest);
  process.stdout.write(`komponenty: manifest zapisano dla celów ${componentTargets.join(", ")}\n`);
  const reports: ArtifactReport[] = [];
  for (const target of plan.targets) {
    const componentTarget = componentTargetOf(target);
    const sources = embeddedSources(staged, componentTarget);
    const entry = relative(REPOSITORY, writeEmbeddingEntry(componentTarget, sources, plan.entry, env(PUBLIC_KEY_VARIABLE)));
    const args = commandFor(plan, target, entry);
    process.stdout.write(`bun ${args.join(" ")}\n`);
    execFileSync("bun", args, { cwd: REPOSITORY, stdio: "inherit" });
    const report = describeArtifact(resolve(REPOSITORY, plan.outputDirectory, target.outputFile), target.bunTarget);
    process.stdout.write(`artefakt ${target.outputFile}: ${report.sizeBytes} B, format ${report.format}, SHA-256 ${report.sha256}\n`);
    if (!report.formatOk) {
      throw new Error(`artefakt ${target.outputFile} ma format ${report.format}, oczekiwano ${report.expected}`);
    }
    reports.push(report);
  }
  if (reports.length > 0) writeChecksums(resolve(REPOSITORY, plan.outputDirectory), reports);
  return { staged, reports };
}

if (import.meta.main) await runPlan(buildPlan(process.argv.slice(2)));

export { buildPlan, runPlan };
export type { BuildPlan, BuildResult };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
