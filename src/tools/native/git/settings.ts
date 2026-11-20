// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { EnvSource } from "../core/index.ts";

/** Ustawienia Operatora programu `git` czytane ze zmiennych `DANACO_TOOLS_GIT_<NAZWA>`. */
interface GitSettings {
  timeoutMs: number;
  commitTimeoutMs: number;
  protectedBranches: string[];
  conventionalCommits: boolean;
  /** Katalogi zakresu zapisu; pusta lista wyłącza kontrolę zakresu. */
  writeScope: string[];
  /** Tryb ścisły: znaleziska sekretów nie dają się potwierdzić parametrem `intended`. */
  reviewStrict: boolean;
  subjectMax: number;
  statusLimit: number;
  logMaxCount: number;
  logMaxCountMax: number;
  captureChars: number;
}

const PREFIX = "DANACO_TOOLS_GIT_";
const DEFAULT_PROTECTED = ["main", "master", "release/*"];

function numberSetting(env: EnvSource, name: string, fallback: number, minimum: number): number {
  const value = Number(env[PREFIX + name] ?? "");
  return env[PREFIX + name] !== undefined && Number.isFinite(value) && value >= minimum ? Math.floor(value) : fallback;
}

function listSetting(env: EnvSource, name: string, separator: string, fallback: string[]): string[] {
  const raw = env[PREFIX + name];
  if (raw === undefined) return fallback;
  return raw.split(separator).map((item) => item.trim()).filter((item) => item.length > 0);
}

function readGitSettings(env: EnvSource): GitSettings {
  return {
    timeoutMs: numberSetting(env, "TIMEOUT_S", 30, 1) * 1000,
    commitTimeoutMs: numberSetting(env, "COMMIT_TIMEOUT_S", 120, 1) * 1000,
    protectedBranches: listSetting(env, "PROTECTED_BRANCHES", ",", DEFAULT_PROTECTED),
    conventionalCommits: (env[PREFIX + "CONVENTIONAL_COMMITS"] ?? "1").trim() !== "0",
    writeScope: listSetting(env, "WRITE_SCOPE", ":", []),
    reviewStrict: (env[PREFIX + "REVIEW_STRICT"] ?? "0").trim() === "1",
    subjectMax: numberSetting(env, "SUBJECT_MAX", 72, 20),
    statusLimit: numberSetting(env, "STATUS_LIMIT_DEFAULT", 200, 1),
    logMaxCount: numberSetting(env, "LOG_MAX_COUNT_DEFAULT", 30, 1),
    logMaxCountMax: numberSetting(env, "LOG_MAX_COUNT_MAX", 500, 1),
    captureChars: numberSetting(env, "CAPTURE_CHARS", 400_000, 1000),
  };
}

export { readGitSettings, DEFAULT_PROTECTED };
export type { GitSettings };
