// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved. Danaco Code 1.1.0
// Buduje kompletny artefakt Code CLI per platforma (bun --compile) — cała logika i narzędzia w środku.
// Przed kompilacją generuje moduł kopii wbudowanych zasobów (prompty, skille, przewodniki, wykazy).
// Duże komponenty (modele głosu, STT, OCR, translacji) nie leżą w pliku instalacyjnym; instalacja
// obligatoryjnie dociąga wszystkie niezbędne komponenty (provisioning), aż każde narzędzie działa.

import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describeArtifact, writeChecksums } from "./build-artifacts.ts";
import type { ArtifactReport } from "./build-artifacts.ts";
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

const REPOSITORY = resolve(import.meta.dir, "..");
const ENTRY_VARIABLE = "DANACO_BUILD_ENTRY";
const OUTPUT_DIR_VARIABLE = "DANACO_BUILD_OUTPUT_DIR";
const TARGETS_VARIABLE = "DANACO_BUILD_TARGETS";
const DEFAULT_ENTRY = "src/cli.ts";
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
  const value = process.env[name];
  return value === undefined || value === "" ? undefined : value;
}

function outputFileFor(bunTarget: string): string {
  const suffix = bunTarget.includes("windows") ? ".exe" : "";
  return `${OUTPUT_PREFIX}-${bunTarget.replace(/^bun-/, "")}${suffix}`;
}

/** Cel kompilacji odpowiadający systemowi i architekturze hosta budowy. */
function hostTarget(): string {
  const system = process.platform === "win32" ? "windows" : process.platform;
  return `bun-${system}-${process.arch}`;
}

/**
 * Wyznacza cele kompilacji. Zmienna DANACO_BUILD_TARGETS ma pierwszeństwo; przełącznik `--all`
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
 * Biblioteki natywne wyłączone z pakietu. Pliki `.node` zależą od systemu i architektury, więc nie
 * są osadzane w pliku wykonywalnym; moduły mediów ładują je leniwie, a brak biblioteki kończy się
 * kontrolowanym błędem wskazującym sektor provisioningu komponentów.
 */
const EXTERNAL_MODULES: readonly string[] = [
  "@hyzyla/pdfium",
  "node-av-lgpl",
  "node-av-lgpl/*",
  "sherpa-onnx-node",
  "tesseract.js",
];

/**
 * Dodatkowe punkty wejścia kompilacji: pliki wątków roboczych. Bun osadza je w pliku wykonywalnym
 * pod ścieżką względną do korzenia repozytorium (opcja `--root`), z rozszerzeniem `.js`. Moduł
 * odczytu PDF wyznacza tę ścieżkę w czasie działania, więc wątek roboczy działa zarówno ze źródeł,
 * jak i ze skompilowanego pliku.
 */
const WORKER_ENTRIES: readonly string[] = ["src/tools/native/media/backends/pdf-worker.ts"];

function commandFor(plan: BuildPlan, target: BuildTarget): string[] {
  return [
    "build",
    "--compile",
    `--target=${target.bunTarget}`,
    "--root",
    ".",
    ...EXTERNAL_MODULES.flatMap((module) => ["--external", module]),
    plan.entry,
    ...WORKER_ENTRIES,
    "--outfile",
    join(plan.outputDirectory, target.outputFile),
  ];
}

/** Generuje moduł kopii wbudowanych zasobów; plik jest nadpisywany tylko wtedy, gdy jego treść ulega zmianie. */
function embedResources(): void {
  const output = join(REPOSITORY, OUTPUT_RELATIVE_PATH);
  const generated = generateModule(join(REPOSITORY, "src"));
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

function runPlan(plan: BuildPlan): void {
  if (!plan.dryRun) embedResources();
  const reports: ArtifactReport[] = [];
  for (const target of plan.targets) {
    const args = commandFor(plan, target);
    process.stdout.write(`bun ${args.join(" ")}\n`);
    if (plan.dryRun) continue;
    execFileSync("bun", args, { cwd: REPOSITORY, stdio: "inherit" });
    const report = describeArtifact(resolve(REPOSITORY, plan.outputDirectory, target.outputFile), target.bunTarget);
    process.stdout.write(`artefakt ${target.outputFile}: ${report.sizeBytes} B, format ${report.format}, SHA-256 ${report.sha256}\n`);
    if (!report.formatOk) {
      throw new Error(`artefakt ${target.outputFile} ma format ${report.format}, oczekiwano ${report.expected}`);
    }
    reports.push(report);
  }
  if (reports.length > 0) writeChecksums(resolve(REPOSITORY, plan.outputDirectory), reports);
}

runPlan(buildPlan(process.argv.slice(2)));
