// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Test dymny pliku wykonywalnego linux-x64: plik jest budowany poleceniem budowy, kopiowany do pustego
// katalogu poza repozytorium i uruchamiany z pustym katalogiem domowym. Test sprawdza, że pierwszy start
// instaluje wszystkie komponenty, drugi niczego nie instaluje, zmieniony albo usunięty plik jest przywracany,
// błąd instalacji kończy proces bez sesji, a narzędzia mediów działają na bibliotekach natywnych z katalogu
// komponentów. Test uruchamia polecenie `bun run test:smoke`.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { bundledComponentManifest } from "../../src/components/bundled.ts";
import { inspectComponents } from "../../src/components/install.ts";
import { filesForTarget } from "../../src/components/manifest.ts";
import { encodeWav } from "../../src/tools/native/media/audio.ts";
import { AssetStore } from "../../src/tools/native/media/assets.ts";
import { SherpaVoice } from "../../src/tools/native/media/backends/speech.ts";
import { textPdf, textPng } from "./fixtures/media-files.ts";

const REPOSITORY = resolve(import.meta.dir, "..", "..");
const SUPPORTED = process.platform === "linux" && process.arch === "x64";
const MANIFEST = bundledComponentManifest();
const FILES = filesForTarget(MANIFEST, "linux-x64");

let work = "";
let home = "";
let executable = "";
let components = "";

/** Funkcja zwraca środowisko procesu potomnego, które zawiera wyłącznie ścieżkę wyszukiwania i pusty katalog domowy. */
function childEnvironment(): Record<string, string> {
  return { PATH: process.env["PATH"] ?? "", HOME: home };
}

function run(args: string[], cwd: string = work): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(executable, args, { cwd, encoding: "utf8", env: childEnvironment(), timeout: 300_000 });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function modificationTimes(): Map<string, number> {
  return new Map(FILES.map((item) => [item.file.path, statSync(join(components, item.file.path)).mtimeMs]));
}

interface ToolReply {
  isError: boolean;
  structured: Record<string, unknown>;
  text: string;
}

/** Wywołuje narzędzia serwera MCP pliku wykonywalnego jednym procesem i zwraca odpowiedzi w kolejności żądań. */
function callTools(calls: ReadonlyArray<{ name: string; arguments: Record<string, unknown> }>): ToolReply[] {
  const messages = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "smoke", version: "1" } } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    ...calls.map((call, index) => ({ jsonrpc: "2.0", id: index + 2, method: "tools/call", params: call })),
  ];
  const result = spawnSync(executable, ["mcp", "serve"], {
    cwd: work,
    encoding: "utf8",
    env: childEnvironment(),
    input: messages.map((message) => JSON.stringify(message)).join("\n") + "\n",
    timeout: 600_000,
    maxBuffer: 256 * 1024 * 1024,
  });
  const replies = new Map<number, ToolReply>();
  for (const line of result.stdout.split("\n")) {
    if (line.trim() === "") continue;
    const parsed = JSON.parse(line) as { id?: number; result?: { isError?: boolean; content?: Array<{ text?: string }>; structuredContent?: Record<string, unknown> } };
    if (parsed.id === undefined || parsed.id < 2) continue;
    replies.set(parsed.id, {
      isError: parsed.result?.isError === true,
      structured: parsed.result?.structuredContent ?? {},
      text: (parsed.result?.content ?? []).map((part) => part.text ?? "").join("\n"),
    });
  }
  return calls.map((_call, index) => replies.get(index + 2) ?? { isError: true, structured: {}, text: `brak odpowiedzi; stderr: ${result.stderr}` });
}

describe.skipIf(!SUPPORTED)("plik wykonywalny linux-x64 z osadzonymi komponentami", () => {
  beforeAll(() => {
    work = mkdtempSync(join(tmpdir(), "danaco-smoke-"));
    home = join(work, "home");
    mkdirSync(home);
    const prebuilt = process.env["DANACO_SMOKE_EXECUTABLE"];
    let built = prebuilt ?? "";
    if (prebuilt === undefined || prebuilt === "") {
      const output = join(work, "dist");
      const build = spawnSync("bun", ["scripts/build-exe.ts"], {
        cwd: REPOSITORY,
        encoding: "utf8",
        env: { ...process.env, DANACO_BUILD_TARGETS: "bun-linux-x64", DANACO_BUILD_OUTPUT_DIR: output },
        timeout: 540_000,
      });
      expect(build.status).toBe(0);
      built = join(output, "danaco-code-linux-x64");
    }
    const bin = join(work, "bin");
    mkdirSync(bin);
    executable = join(bin, "danaco-code");
    copyFileSync(built, executable);
    components = join(home, ".local", "share", "danaco-code", "components");
  }, 600_000);

  afterAll(() => {
    rmSync(work, { recursive: true, force: true });
  });

  test("a: pierwszy start instaluje wszystkie komponenty", async () => {
    expect(existsSync(components)).toBe(false);
    const first = run(["--version"]);
    expect(first.status).toBe(0);
    expect(first.stdout).toContain("Danaco Code");
    expect(first.stderr).toContain(`instalacja komponentów: ${FILES.length} z ${FILES.length} plików`);
    expect(await inspectComponents(MANIFEST, "linux-x64", components)).toEqual([]);
    const help = run(["--help"]);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("--version");
  }, 300_000);

  test("b: drugi start niczego nie instaluje", () => {
    const before = modificationTimes();
    const second = run(["--version"]);
    expect(second.status).toBe(0);
    expect(second.stderr).not.toContain("instalacja");
    expect(modificationTimes()).toEqual(before);
  }, 300_000);

  test("c: usunięty i zmieniony plik komponentu są przywracane przy kolejnym starcie", async () => {
    const removed = join(components, "node_modules", "sherpa-onnx-linux-x64", "sherpa-onnx.node");
    const changed = join(components, "node_modules", "tesseract.js-core", "tesseract-core-simd-lstm.wasm");
    rmSync(removed);
    const bytes = readFileSync(changed);
    bytes[bytes.length - 1] = (bytes[bytes.length - 1] ?? 0) ^ 0xff;
    writeFileSync(changed, bytes);
    const third = run(["--version"]);
    expect(third.status).toBe(0);
    expect(third.stderr).toContain(`instalacja komponentów: 2 z ${FILES.length} plików`);
    expect(await inspectComponents(MANIFEST, "linux-x64", components)).toEqual([]);
    expect(run(["--version"]).stderr).not.toContain("instalacja");
  }, 300_000);

  test("niepowodzenie instalacji kończy proces z nazwą komponentu i nie uruchamia sesji", () => {
    const blocked = join(components, "node_modules", "node-av-lgpl", "package.json");
    rmSync(blocked);
    mkdirSync(blocked);
    writeFileSync(join(blocked, "zajete"), "x");
    const failed = run(["--version"]);
    expect(failed.status).toBe(1);
    expect(failed.stdout).toBe("");
    expect(failed.stderr).toContain("sesja nie została uruchomiona");
    expect(failed.stderr).toContain("node-av-lgpl");
    rmSync(blocked, { recursive: true, force: true });
    expect(run(["--version"]).status).toBe(0);
  }, 300_000);

  test("d: narzędzia mediów działają na bibliotekach natywnych z katalogu komponentów", async () => {
    const files = join(work, "files");
    mkdirSync(files);
    writeFileSync(join(files, "tekst.pdf"), textPdf("Danaco PDF test"));
    writeFileSync(join(files, "napis.png"), await textPng("DANACO TEST"));
    const voice = new SherpaVoice(new AssetStore(join(REPOSITORY, "build", "media-store")), 2);
    const speech = await voice.synthesize({ sentences: ["Dzień dobry, to jest próba rozpoznawania mowy."], voice: "gosia", rate: 1 });
    writeFileSync(join(files, "mowa.wav"), encodeWav(speech));
    const [pdf, ocr, info, audio] = callTools([
      { name: "MediaRead", arguments: { action: "ocr", file_path: join(files, "tekst.pdf"), languages: ["eng"] } },
      { name: "MediaRead", arguments: { action: "ocr", file_path: join(files, "napis.png"), languages: ["eng"] } },
      { name: "MediaRead", arguments: { action: "info", file_path: join(files, "mowa.wav") } },
      { name: "MediaRead", arguments: { action: "audio", file_path: join(files, "mowa.wav") } },
    ]);
    expect(pdf).toMatchObject({ isError: false });
    expect(pdf?.text.toLowerCase()).toContain("danaco pdf test");
    expect(ocr).toMatchObject({ isError: false });
    expect(ocr?.text.toLowerCase()).toContain("danaco");
    expect(info).toMatchObject({ isError: false });
    expect(info?.text.toLowerCase()).toContain("wav");
    expect(audio).toMatchObject({ isError: false });
    expect(audio?.structured["language"]).toBe("pl");
    expect(Number(audio?.structured["words"])).toBeGreaterThanOrEqual(5);
  }, 600_000);
});

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
