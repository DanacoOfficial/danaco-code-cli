// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved. Danaco Code 1.1.0
// Buduje kompletny artefakt Code CLI per platforma (bun --compile) — cała logika i narzędzia w środku.
// Duże komponenty (modele głosu, STT, OCR, translacji) nie leżą w pliku instalacyjnym; instalacja
// obligatoryjnie dociąga wszystkie niezbędne komponenty (provisioning), aż każde narzędzie działa.

import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";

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

function resolveTargets(): string[] {
  const configured = env(TARGETS_VARIABLE);
  if (configured === undefined) return [...DEFAULT_TARGETS];
  return configured
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function buildPlan(argv: string[]): BuildPlan {
  const dryRun = argv.includes("--dry-run") || argv.includes("--list");
  const targets = resolveTargets().map((bunTarget) => ({ bunTarget, outputFile: outputFileFor(bunTarget) }));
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

function runPlan(plan: BuildPlan): void {
  for (const target of plan.targets) {
    const args = commandFor(plan, target);
    process.stdout.write(`bun ${args.join(" ")}\n`);
    if (plan.dryRun) continue;
    execFileSync("bun", args, { cwd: REPOSITORY, stdio: "inherit" });
  }
}

runPlan(buildPlan(process.argv.slice(2)));
