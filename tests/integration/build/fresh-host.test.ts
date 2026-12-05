// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           tests/integration/build/fresh-host.test.ts
// Responsibility:   Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official Test świeżego hosta: plik wykonywalny zbudowany poleceniem budowy jest kopiowany samodzielnie do pustego katalogu z czystym katalogiem domowym i zmiennymi XDG, a następnie uruchamiany bez dostępu do repozytorium. Test sprawdza `--version`, `--help`, wymianę `initialize` i `tools/list` serwera MCP, odczyt zasobów wbudowanych (prompt systemowy, styl wyjścia, cennik, przewodnik), utworzenie katalogów produktu przy pierwszym uruchomieniu oraz brak odczytów z dysku poza katalogami hosta. Plik wykonywalny wymaga kompletu komponentów przed startem, więc host z plikiem wykonywalnym ma w katalogu komponentów komplet plików celu, który normalnie dociąga instalacja z punktu dystrybucji (jej przebieg sprawdza test czystej maszyny).
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { stageComponents } from "../../../tools/build/build-components.ts";
import { componentsDirectory } from "@danaco-code-cli/engine/components/paths.ts";
import { componentTargetOfBun } from "@danaco-code-cli/engine/components/target.ts";
import { resolvePlatformPaths } from "@danaco-code-cli/config/platform.ts";

const REPOSITORY = resolve(import.meta.dir, "..", "..", "..");
const PROBE_SOURCE = "tests/integration/build/fixtures/resource-probe.ts";
const BUILD_TIMEOUT = 180_000;

/** Cel kompilacji odpowiadający hostowi testu albo wartość pusta, gdy host nie jest obsługiwany. */
function hostTarget(): string | undefined {
  const system = { linux: "linux", darwin: "darwin", win32: "windows" }[process.platform as string];
  const architecture = { x64: "x64", arm64: "arm64" }[process.arch as string];
  return system !== undefined && architecture !== undefined ? `bun-${system}-${architecture}` : undefined;
}

const TARGET = hostTarget();
const SUFFIX = process.platform === "win32" ? ".exe" : "";

interface FreshHost {
  readonly root: string;
  readonly home: string;
  readonly cwd: string;
  readonly executable: string;
  readonly env: Record<string, string>;
}

let workspace = "";
let builtExecutable = "";
let probeExecutable = "";
let installedComponents = "";

beforeAll(async () => {
  if (TARGET === undefined) return;
  workspace = mkdtempSync(join(tmpdir(), "danaco-fresh-"));
  const output = join(workspace, "build");
  mkdirSync(output, { recursive: true });
  const build = spawnSync("bun", ["tools/build/build-exe.ts"], {
    cwd: REPOSITORY,
    encoding: "utf8",
    env: { ...process.env, DANACO_CODE_CLI_BUILD_TARGETS: TARGET, DANACO_CODE_CLI_BUILD_OUTPUT_DIR: output },
  });
  if (build.status !== 0) throw new Error(`Budowa pliku wykonywalnego nie powiodła się: ${build.stderr}`);
  builtExecutable = join(output, `danaco-code-${TARGET.replace(/^bun-/, "")}${SUFFIX}`);
  installedComponents = await collectComponents(TARGET, join(workspace, "components"));
  probeExecutable = join(output, `resource-probe${SUFFIX}`);
  const probe = spawnSync("bun", ["build", "--compile", `--target=${TARGET}`, "--root", ".", PROBE_SOURCE, "--outfile", probeExecutable], {
    cwd: REPOSITORY,
    encoding: "utf8",
  });
  if (probe.status !== 0) throw new Error(`Budowa sondy zasobów nie powiodła się: ${probe.stderr}`);
}, BUILD_TIMEOUT);

/** Zbiera komplet plików komponentów celu w katalogu wzorcowym, w układzie katalogu komponentów produktu. */
async function collectComponents(bunTarget: string, destination: string): Promise<string> {
  const target = componentTargetOfBun(bunTarget);
  if (target === undefined) throw new Error(`cel ${bunTarget} nie ma zestawu komponentów`);
  const staged = await stageComponents([target]);
  for (const component of staged.components) {
    for (const file of [...component.shared, ...(component.byTarget.get(target) ?? [])]) {
      const path = join(destination, file.path);
      mkdirSync(dirname(path), { recursive: true });
      copyFileSync(file.source, path);
    }
  }
  return destination;
}

/** Odtwarza drzewo katalogów dowiązaniami twardymi plików, a przy innym systemie plików kopiami. */
function mirrorTree(source: string, destination: string): void {
  mkdirSync(destination, { recursive: true });
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const from = join(source, entry.name);
    const to = join(destination, entry.name);
    if (entry.isDirectory()) mirrorTree(from, to);
    else {
      try {
        linkSync(from, to);
      } catch {
        copyFileSync(from, to);
      }
    }
  }
}

afterAll(() => {
  if (workspace !== "") rmSync(workspace, { recursive: true, force: true });
});

/** Tworzy pusty host: katalogi domowy, XDG i tymczasowy oraz samą kopię pliku wykonywalnego. */
function freshHost(source: string, name: string): FreshHost {
  const root = mkdtempSync(join(workspace, "host-"));
  const home = join(root, "home");
  const cwd = join(root, "cwd");
  const bin = join(root, "bin");
  const temporary = join(root, "tmp");
  for (const directory of [home, cwd, bin, temporary]) mkdirSync(directory, { recursive: true });
  const executable = join(bin, `${name}${SUFFIX}`);
  copyFileSync(source, executable);
  const env: Record<string, string> = {
    PATH: process.env["PATH"] ?? "",
    HOME: home,
    USERPROFILE: home,
    APPDATA: join(home, "AppData", "Roaming"),
    LOCALAPPDATA: join(home, "AppData", "Local"),
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_DATA_HOME: join(home, ".local", "share"),
    XDG_CACHE_HOME: join(home, ".cache"),
    XDG_STATE_HOME: join(home, ".local", "state"),
    TMPDIR: temporary,
    TEMP: temporary,
    TMP: temporary,
  };
  return { root, home, cwd, executable, env };
}

/** Tworzy host z plikiem wykonywalnym i kompletem komponentów w katalogu komponentów produktu. */
function installedHost(source: string, name: string): FreshHost {
  const host = freshHost(source, name);
  mirrorTree(installedComponents, componentsDirectory({ platform: process.platform, env: host.env, homeDir: host.home }));
  return host;
}

const MCP_REQUESTS = [
  { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fresh-host-test", version: "1" } } },
  { jsonrpc: "2.0", method: "notifications/initialized" },
  { jsonrpc: "2.0", id: 2, method: "tools/list" },
]
  .map((request) => JSON.stringify(request))
  .join("\n");

function runMcp(host: FreshHost, prefix: readonly string[] = []): { status: number | null; responses: Record<string, any>[] } {
  const [command = host.executable, ...leading] = prefix.length > 0 ? prefix : [host.executable];
  const run = spawnSync(command, [...leading, ...(prefix.length > 0 ? [host.executable] : []), "mcp", "serve"], {
    cwd: host.cwd,
    env: host.env,
    input: MCP_REQUESTS + "\n",
    encoding: "utf8",
    timeout: 60_000,
  });
  const responses = run.stdout
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as Record<string, any>);
  return { status: run.status, responses };
}

test.skipIf(TARGET === undefined)(
  "plik wykonywalny uruchomiony samodzielnie odpowiada na --version i --help",
  () => {
    const host = installedHost(builtExecutable, "danaco-code");
    const version = spawnSync(host.executable, ["--version"], { cwd: host.cwd, env: host.env, encoding: "utf8" });
    expect(version.status).toBe(0);
    expect(version.stdout).toContain("Danaco Code");
    const help = spawnSync(host.executable, ["--help"], { cwd: host.cwd, env: host.env, encoding: "utf8" });
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("--version");
  },
  BUILD_TIMEOUT,
);

test.skipIf(TARGET === undefined)(
  "serwer MCP na świeżym hoście odpowiada na initialize i tools/list",
  () => {
    const host = installedHost(builtExecutable, "danaco-code");
    const { status, responses } = runMcp(host);
    expect(status).toBe(0);
    const initialize = responses.find((response) => response["id"] === 1);
    expect(initialize?.["result"]?.serverInfo?.name).toBe("danaco-code");
    const list = responses.find((response) => response["id"] === 2);
    const names = (list?.["result"]?.tools as { name: string }[]).map((tool) => tool.name);
    expect(names.length).toBeGreaterThan(10);
    expect(names).toContain("Agent");
  },
  BUILD_TIMEOUT,
);

test.skipIf(TARGET === undefined)(
  "zasoby wbudowane są czytelne na świeżym hoście: prompt systemowy, styl wyjścia, cennik i przewodnik",
  () => {
    const host = freshHost(probeExecutable, "resource-probe");
    const run = spawnSync(host.executable, [], { cwd: host.cwd, env: host.env, encoding: "utf8" });
    expect(run.status).toBe(0);
    const result = JSON.parse(run.stdout.trim().split("\n").pop() ?? "{}") as Record<string, unknown>;
    expect(result["systemPromptLength"]).toBeGreaterThan(100);
    expect(result["skillLength"]).toBeGreaterThan(100);
    expect(result["guideSource"]).toBe("embedded");
    expect(result["guideLength"]).toBeGreaterThan(100);
    expect((result["styleNames"] as string[]).length).toBeGreaterThan(0);
    expect(result["stylePromptLength"]).toBeGreaterThan(100);
    expect(result["pricingInputPerM"]).toBeGreaterThan(0);
    expect(result["catalogSize"]).toBe(0);
  },
  BUILD_TIMEOUT,
);

test.skipIf(TARGET === undefined)(
  "pierwsze uruchomienie tworzy katalogi konfiguracji, danych, pamięci podręcznej i stanu bez błędów",
  () => {
    const host = installedHost(builtExecutable, "danaco-code");
    const expected = resolvePlatformPaths({ platform: process.platform, env: host.env, homeDir: host.home });
    const directories = [expected.configHome, expected.dataHome, expected.cacheHome, expected.stateHome];
    for (const directory of directories.filter((item) => item !== expected.dataHome)) expect(existsSync(directory)).toBe(false);
    const first = runMcp(host);
    expect(first.status).toBe(0);
    for (const directory of directories) expect(existsSync(directory)).toBe(true);
    const second = runMcp(host);
    expect(second.status).toBe(0);
    expect(second.responses.length).toBe(first.responses.length);
  },
  BUILD_TIMEOUT,
);

/** Wynik próby użycia programu strace; wartość fałszywa, gdy program lub śledzenie są niedostępne. */
function tracingAvailable(): boolean {
  if (process.platform !== "linux") return false;
  const probe = spawnSync("strace", ["-qq", "-o", "/dev/null", "true"], { encoding: "utf8" });
  return probe.status === 0;
}

const TRACING = tracingAvailable();
const SYSTEM_PREFIXES = ["/proc", "/sys", "/dev", "/etc", "/usr", "/lib", "/lib64", "/bin", "/sbin", "/run", "/opt"];
const SYSCALLS = /^(?:\d+\s+)?(openat|open|stat|newfstatat|statx|lstat|access|faccessat2?|readlink|readlinkat|getdents64)\(/;

/**
 * Zwraca odczyty z dysku niedozwolone na świeżym hoście. Niedozwolony jest każdy dostęp do ścieżki w repozytorium
 * albo w wirtualnym systemie plików pliku wykonywalnego oraz każde udane otwarcie pliku poza katalogami hosta,
 * katalogiem tymczasowym i katalogami systemowymi. Otwarcie katalogu nadrzędnego tych miejsc jest składnikiem
 * rozwiązywania ścieżki i nie jest odczytem zasobu.
 */
function forbiddenAccesses(trace: string, host: FreshHost): string[] {
  const allowedRoots = [realpathSync(host.root), host.root, realpathSync(tmpdir()), ...SYSTEM_PREFIXES];
  const repository = realpathSync(REPOSITORY);
  const found = new Set<string>();
  for (const line of trace.split("\n")) {
    const call = SYSCALLS.exec(line);
    if (call === null) continue;
    const quoted = /"((?:[^"\\]|\\.)*)"/.exec(line);
    if (quoted === null) continue;
    const path = quoted[1] ?? "";
    if (!path.startsWith("/")) continue;
    const succeeded = !/=\s*-1\s/.test(line);
    const opens = call[1] === "openat" || call[1] === "open";
    const insideRepository = path === repository || path.startsWith(`${repository}/`);
    const virtual = path.startsWith("/$bunfs");
    const directory = path.endsWith("/") ? path : `${path}/`;
    const ancestor = allowedRoots.some((root) => `${root}/`.startsWith(directory));
    const outside = !ancestor && !allowedRoots.some((root) => path === root || path.startsWith(`${root}/`));
    if (insideRepository || virtual || (opens && succeeded && outside)) found.add(`${call[1]} ${path}`);
  }
  return [...found].sort();
}

test.skipIf(TARGET === undefined || !TRACING)(
  "serwer MCP na świeżym hoście nie czyta zasobów z dysku poza katalogami hosta",
  () => {
    const host = installedHost(builtExecutable, "danaco-code");
    const trace = join(host.root, "trace.txt");
    const { status } = runMcp(host, ["strace", "-f", "-qq", "-o", trace]);
    expect(status).toBe(0);
    expect(forbiddenAccesses(readFileSync(trace, "utf8"), host)).toEqual([]);
  },
  BUILD_TIMEOUT,
);

test.skipIf(TARGET === undefined || !TRACING)(
  "odczyt zasobów wbudowanych na świeżym hoście nie sięga do dysku poza katalogami hosta",
  () => {
    const host = freshHost(probeExecutable, "resource-probe");
    const trace = join(host.root, "trace.txt");
    const run = spawnSync("strace", ["-f", "-qq", "-o", trace, host.executable], { cwd: host.cwd, env: host.env, encoding: "utf8" });
    expect(run.status).toBe(0);
    expect(forbiddenAccesses(readFileSync(trace, "utf8"), host)).toEqual([]);
  },
  BUILD_TIMEOUT,
);

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
