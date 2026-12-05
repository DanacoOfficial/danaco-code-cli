// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           tests/integration/build/clean-machine.test.ts
// Responsibility:   Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official Test na czystej maszynie dla pliku wykonywalnego linux-x64. Test buduje katalog dystrybucji skryptem wydawcy (kompilacja, paczki, podpisany wykaz) z parą kluczy utworzoną na czas testu, udostępnia go lokalnym serwerem odtwarzającym umowę interfejsu produktu (adres podany zmienną DANACO_CODE_CLI_CODE_API_URL, klucz dostępu w nagłówku Authorization), kopiuje plik wykonywalny do pustego katalogu i uruchamia go z pustym katalogiem domowym. Sprawdza, że pierwsza instalacja pobiera komplet paczek tylko dla bieżącego systemu, drugi start niczego nie zmienia, uszkodzony plik zostaje naprawiony, a niedostępny punkt dystrybucji, brak adresu, brak klucza dostępu, klucz dostępu odrzucony przez punkt i wykaz podpisany obcym kluczem dają odmowę bez sesji oraz że funkcje mediów działają z pliku wykonywalnego: odczyt skanów zdegradowanych w sześciu językach, poprawa obrazu, transkrypcja rozmów w sześciu językach i odczyt krótkiego filmu. Test uruchamia polecenie `bun run test:clean-machine`.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { bundledComponentManifest } from "@danaco-code-cli/engine/components/bundled.ts";
import { inspectComponents } from "@danaco-code-cli/engine/components/install.ts";
import { downloadUnits, filesForTarget } from "@danaco-code-cli/engine/components/manifest.ts";
import { generateEd25519KeyPair, signEd25519 } from "@danaco-code-cli/crypto/ed25519.ts";
import { TEST_TOKEN, serve } from "../../../packages/engine/tests/components/helpers.ts";
import type { ServerBehavior } from "../../../packages/engine/tests/components/helpers.ts";

const REPOSITORY = resolve(import.meta.dir, "..", "..", "..");
const FIXTURES = join(import.meta.dir, "fixtures", "media");
const SUPPORTED = process.platform === "linux" && process.arch === "x64";
const MANIFEST = bundledComponentManifest();
const FILES = filesForTarget(MANIFEST, "linux-x64");
const LANGUAGES = ["pol", "eng", "deu", "fra", "rus", "ukr"] as const;
const SPOKEN: Record<string, string> = { pol: "pl", eng: "en", deu: "de", fra: "fr", rus: "ru", ukr: "uk" };

interface References {
  scans: Record<string, string>;
  conversations: Record<string, string>;
  video: { frameTexts: string[]; speech: string; language: string };
}

const REFERENCES = JSON.parse(readFileSync(join(FIXTURES, "references.json"), "utf8")) as References;

let work = "";
let home = "";
let executable = "";
let server: { url: string; stop: () => void } = { url: "", stop: () => undefined };
let distribution = "";
const behavior: ServerBehavior = { requests: [], token: TEST_TOKEN };

function components(base: string = home): string {
  return join(base, ".local", "share", "danaco-code", "components");
}

/** Funkcja zwraca środowisko procesu potomnego z pustym katalogiem domowym i, opcjonalnie, parametrami punktu dystrybucji. */
function childEnvironment(base: string, extra: Record<string, string> = {}): Record<string, string> {
  return { PATH: process.env["PATH"] ?? "", HOME: base, ...extra };
}

/** Funkcja zwraca zmienne wskazujące lokalny punkt dystrybucji jako adres interfejsu produktu i podające klucz dostępu konta. */
function distributionEnvironment(url: string = server.url, token: string = TEST_TOKEN): Record<string, string> {
  return { DANACO_CODE_CLI_CODE_API_URL: url, DANACO_CODE_CLI_ACCESS_KEY: token };
}

/** Funkcja uruchamia plik wykonywalny asynchronicznie, aby lokalny serwer punktu dystrybucji odpowiadał w trakcie jego pracy. */
async function execute(args: string[], base: string, extra: Record<string, string> = {}, input?: string, timeout = 900_000): Promise<{ status: number | null; stdout: string; stderr: string }> {
  const child = Bun.spawn([executable, ...args], { cwd: work, env: childEnvironment(base, extra), stdin: input === undefined ? "ignore" : Buffer.from(input), stdout: "pipe", stderr: "pipe", timeout });
  const [stdout, stderr, status] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  return { status, stdout, stderr };
}

function run(args: string[], base: string, extra: Record<string, string> = {}): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return execute(args, base, extra);
}

function freshHome(name: string): string {
  const path = join(work, name);
  mkdirSync(path);
  return path;
}

function modificationTimes(): Map<string, number> {
  return new Map(FILES.map((item) => [item.file.path, statSync(join(components(), item.file.path)).mtimeMs]));
}

function packageRequests(): string[] {
  return behavior.requests.map((item) => item.path).filter((path) => path.includes("/packages/"));
}

interface ToolReply {
  isError: boolean;
  structured: Record<string, unknown>;
  text: string;
}

/** Wywołuje narzędzia serwera MCP pliku wykonywalnego jednym procesem i zwraca odpowiedzi w kolejności żądań. */
async function callTools(calls: ReadonlyArray<{ name: string; arguments: Record<string, unknown> }>): Promise<ToolReply[]> {
  const messages = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "clean-machine", version: "1" } } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    ...calls.map((call, index) => ({ jsonrpc: "2.0", id: index + 2, method: "tools/call", params: call })),
  ];
  const result = await execute(["mcp", "serve"], home, distributionEnvironment(), messages.map((message) => JSON.stringify(message)).join("\n") + "\n", 1_500_000);
  const replies = new Map<number, ToolReply>();
  for (const line of result.stdout.split("\n")) {
    if (line.trim() === "") continue;
    const parsed = JSON.parse(line) as { id?: number; result?: { isError?: boolean; content?: Array<{ text?: string }>; structuredContent?: Record<string, unknown> } };
    if (parsed.id === undefined || parsed.id < 2) continue;
    replies.set(parsed.id, { isError: parsed.result?.isError === true, structured: parsed.result?.structuredContent ?? {}, text: (parsed.result?.content ?? []).map((part) => part.text ?? "").join("\n") });
  }
  return calls.map((_call, index) => replies.get(index + 2) ?? { isError: true, structured: {}, text: `brak odpowiedzi; stderr: ${result.stderr}` });
}

function distance<T>(left: readonly T[], right: readonly T[]): number {
  let previous = Array.from({ length: right.length + 1 }, (_value, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= right.length; j += 1) current.push(Math.min((previous[j] ?? 0) + 1, (current[j - 1] ?? 0) + 1, (previous[j - 1] ?? 0) + (left[i - 1] === right[j - 1] ? 0 : 1)));
    previous = current;
  }
  return previous[right.length] ?? 0;
}

/** Funkcja oblicza błąd znakowy odczytu po sprowadzeniu białych znaków do pojedynczych spacji. */
function characterError(reference: string, text: string): number {
  const normalize = (value: string): string[] => [...value.split(/\s+/).filter(Boolean).join(" ")];
  const expected = normalize(reference);
  return (100 * distance(expected, normalize(text))) / expected.length;
}

function words(text: string): string[] {
  return text.toLowerCase().replace(/ё/g, "е").replace(/[^\p{L}\p{N}\s']/gu, " ").split(/\s+/).filter(Boolean);
}

/** Funkcja oblicza błąd słów transkrypcji w procentach względem tekstu wzorcowego. */
function wordError(reference: string, text: string): number {
  const expected = words(reference);
  return (100 * distance(expected, words(text))) / expected.length;
}

/** Funkcja zwraca treść odpowiedzi po wierszu podsumowania, który zaczyna się od podanego przedrostka. */
function body(reply: ToolReply, marker: string): string {
  const lines = reply.text.split("\n");
  return lines.slice(lines.findIndex((line) => line.startsWith(marker)) + 1).join("\n");
}

describe.skipIf(!SUPPORTED)("plik wykonywalny linux-x64 na czystej maszynie", () => {
  beforeAll(() => {
    work = mkdtempSync(join(tmpdir(), "danaco-clean-machine-"));
    home = freshHome("home");
    const prebuilt = process.env["DANACO_CLEAN_MACHINE_DISTRIBUTION"];
    if (prebuilt !== undefined && prebuilt !== "") {
      distribution = prebuilt;
    } else {
      distribution = join(work, "distribution");
      const keyFile = join(work, "signing-key.pem");
      writeFileSync(keyFile, generateEd25519KeyPair().privateKeyPem, { mode: 0o600 });
      const build = spawnSync("bun", ["tools/build/build-distribution.ts", "linux-x64", "--out", distribution, "--signing-key", keyFile], {
        cwd: REPOSITORY,
        encoding: "utf8",
        timeout: 1_500_000,
        maxBuffer: 64 * 1024 * 1024,
      });
      expect(build.status, build.stderr).toBe(0);
    }
    server = serve(distribution, behavior);
    const bin = join(work, "bin");
    mkdirSync(bin);
    executable = join(bin, "danaco-code");
    copyFileSync(join(distribution, "executables", "danaco-code-linux-x64"), executable);
    console.log(`plik wykonywalny: ${(statSync(executable).size / 1_048_576).toFixed(1)} MB`);
  }, 1_800_000);

  afterAll(() => {
    server.stop();
    rmSync(work, { recursive: true, force: true });
  });

  test("a: pierwsza instalacja pobiera komplet paczek tylko dla bieżącego systemu", async () => {
    expect(existsSync(components())).toBe(false);
    const first = await run(["--version"], home, distributionEnvironment());
    expect(first.status, first.stderr).toBe(0);
    expect(first.stdout).toContain("Danaco Code");
    expect(first.stderr).toContain("instalacja komponentów osadzonych");
    expect(first.stderr).toContain("pobieranie natives-linux-x64");
    expect(await inspectComponents(MANIFEST, "linux-x64", components())).toEqual([]);
    const expected = downloadUnits(MANIFEST, "linux-x64").map((unit) => unit.archive).sort();
    expect(packageRequests().map((path) => path.replace("v1/code/components/packages/", "") + ".tar.gz").sort()).toEqual(expected);
    expect(behavior.requests.every((item) => item.authorization === `Bearer ${TEST_TOKEN}`)).toBe(true);
    expect(packageRequests().some((path) => /darwin|windows|arm64/.test(path))).toBe(false);
    for (const line of first.stderr.split("\n").filter((item) => item.includes("instalacja komponentu"))) console.log(line);
    expect(existsSync(join(components(), "bin", "rg"))).toBe(true);
  }, 900_000);

  test("b: drugi start niczego nie pobiera i niczego nie zmienia", async () => {
    const before = modificationTimes();
    behavior.requests.length = 0;
    const second = await run(["--version"], home, distributionEnvironment());
    expect(second.status).toBe(0);
    expect(second.stderr).not.toContain("pobieranie");
    expect(second.stderr).not.toContain("instalacja komponentów");
    expect(modificationTimes()).toEqual(before);
    expect(behavior.requests).toEqual([]);
  }, 300_000);

  test("c: uszkodzony i usunięty plik zostają naprawione przez pobranie tylko ich paczek", async () => {
    const program = join(components(), "bin", "rg");
    const bytes = readFileSync(program);
    bytes[bytes.length - 1] = (bytes[bytes.length - 1] ?? 0) ^ 0xff;
    writeFileSync(program, bytes);
    rmSync(join(components(), "node_modules", "tesseract.js", "package.json"));
    behavior.requests.length = 0;
    const third = await run(["--version"], home, distributionEnvironment());
    expect(third.status, third.stderr).toBe(0);
    expect(third.stderr).toContain("instalacja komponentów osadzonych: 1 z");
    expect(packageRequests()).toHaveLength(1);
    expect(packageRequests()[0]).toContain("ripgrep-linux-x64");
    expect(await inspectComponents(MANIFEST, "linux-x64", components())).toEqual([]);
    expect((await run(["--version"], home, distributionEnvironment())).stderr).not.toContain("pobieranie");
  }, 300_000);

  test("d: niedostępny punkt dystrybucji daje odmowę z listą braków i bez sesji", async () => {
    const empty = freshHome("home-unreachable");
    const dead = serve(distribution, { requests: [] });
    dead.stop();
    const failed = await run(["--version"], empty, distributionEnvironment(dead.url));
    expect(failed.status).toBe(1);
    expect(failed.stdout).toBe("");
    expect(failed.stderr).toContain("sesja nie została uruchomiona");
    expect(failed.stderr).toContain("niedostępny");
    expect(failed.stderr).toMatch(/brakujące komponenty: .*natives/);
    expect(existsSync(join(components(empty), "media"))).toBe(false);
    expect(existsSync(join(components(empty), "node_modules", "onnxruntime-node"))).toBe(false);
  }, 300_000);

  test("e: brak adresu interfejsu produktu daje odmowę z pozycją do dokończenia", async () => {
    const failed = await run(["--version"], freshHome("home-unconfigured"), { DANACO_CODE_CLI_ACCESS_KEY: TEST_TOKEN });
    expect(failed.status).toBe(1);
    expect(failed.stdout).toBe("");
    expect(failed.stderr).toContain("brak punktu dystrybucji komponentów (do dokończenia)");
    expect(failed.stderr).toContain("DANACO_CODE_CLI_CODE_API_URL");
  }, 300_000);

  test("f: brak klucza dostępu i klucz odrzucony przez punkt dystrybucji dają odmowę bez sesji", async () => {
    const withoutKey = await run(["--version"], freshHome("home-no-key"), { DANACO_CODE_CLI_CODE_API_URL: server.url });
    expect(withoutKey.status).toBe(1);
    expect(withoutKey.stderr).toContain("brak klucza dostępu konta Danaco");
    behavior.requests.length = 0;
    const rejected = await run(["--version"], freshHome("home-bad-key"), distributionEnvironment(server.url, "obcy-klucz"));
    expect(rejected.status).toBe(1);
    expect(rejected.stderr).toContain("odrzucił klucz dostępu");
    expect(packageRequests()).toEqual([]);
  }, 300_000);

  test("g: wykaz podpisany innym kluczem zostaje odrzucony przed pobraniem paczek", async () => {
    const foreign = generateEd25519KeyPair();
    const relay = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(request) {
        const upstream = await fetch(`${server.url}${new URL(request.url).pathname}${new URL(request.url).search}`, { headers: request.headers });
        if (!new URL(request.url).pathname.endsWith("/manifest")) return upstream;
        const text = await upstream.text();
        return new Response(text, { status: upstream.status, headers: { "x-danaco-signature": signEd25519(foreign.privateKeyPem, text) } });
      },
    });
    try {
      behavior.requests.length = 0;
      const failed = await run(["--version"], freshHome("home-foreign-key"), distributionEnvironment(`http://127.0.0.1:${relay.port}`));
      expect(failed.status).toBe(1);
      expect(failed.stderr).toContain("podpis wykazu");
      expect(packageRequests()).toEqual([]);
    } finally {
      void relay.stop(true);
    }
  }, 300_000);

  test("h: funkcje mediów działają z pliku wykonywalnego na przykładowych danych", async () => {
    const calls: Array<{ name: string; arguments: Record<string, unknown> }> = [];
    for (const language of LANGUAGES) calls.push({ name: "MediaRead", arguments: { action: "ocr", file_path: join(FIXTURES, `scan-${language}.jpg`), max_chars: 20000 } });
    for (const language of LANGUAGES) calls.push({ name: "MediaRead", arguments: { action: "audio", file_path: join(FIXTURES, `conversation-${language}.wav`), timestamps: "none", max_chars: 20000 } });
    calls.push({ name: "MediaRead", arguments: { action: "enhance", file_path: join(FIXTURES, "scan-pol.jpg"), operations: ["denoise", "contrast"], scale: 2 } });
    calls.push({ name: "MediaRead", arguments: { action: "video", file_path: join(FIXTURES, "clip.avi"), interval_s: 3, max_frames: 4, max_chars: 20000 } });
    calls.push({ name: "MediaRead", arguments: { action: "info", file_path: join(FIXTURES, "clip.avi") } });
    calls.push({ name: "MediaRead", arguments: { action: "enhance", file_path: join(FIXTURES, "scan-pol.jpg") } });
    const replies = await callTools(calls);
    const rows: string[] = [];

    LANGUAGES.forEach((language, index) => {
      const reply = replies[index] as ToolReply;
      expect(reply.isError, reply.text).toBe(false);
      const error = characterError(REFERENCES.scans[language] ?? "", body(reply, "Strony: "));
      rows.push(`OCR ${language}: CER ${error.toFixed(2)}%, ${reply.text.split("\n").find((line) => line.startsWith("Strony: "))?.replace(/, układ wierszy.*/, "")}`);
      expect(error, `${language}: ${body(reply, "Strony: ")}`).toBeLessThanOrEqual(6);
    });

    LANGUAGES.forEach((language, index) => {
      const reply = replies[LANGUAGES.length + index] as ToolReply;
      expect(reply.isError, reply.text).toBe(false);
      const error = wordError(REFERENCES.conversations[language] ?? "", body(reply, "Transkrypcja: "));
      rows.push(`mowa ${language}: WER ${error.toFixed(1)}%, język ${String(reply.structured["language"])}, ${String(reply.structured["duration_s"])} s`);
      expect(reply.structured["language"], language).toBe(SPOKEN[language]);
      expect(error, `${language}: ${reply.text}`).toBeLessThanOrEqual(30);
    });

    const enhanced = replies[LANGUAGES.length * 2] as ToolReply;
    expect(enhanced.isError, enhanced.text).toBe(false);
    expect(enhanced.text).toContain("odszumianie");
    expect(enhanced.text).toContain("Real-ESRGAN");
    const path = String(enhanced.structured["path"]);
    expect(path).toMatch(/\.png$/);
    expect(existsSync(path) ? statSync(path).size : 0).toBeGreaterThan(100_000);
    rows.push(`poprawa obrazu: ${enhanced.text.split("\n")[0]}`);

    const video = replies[LANGUAGES.length * 2 + 1] as ToolReply;
    expect(video.isError, video.text).toBe(false);
    for (const text of REFERENCES.video.frameTexts) expect(video.text.toUpperCase(), text).toContain(text.split(" ")[0] ?? "");
    expect(video.text).toContain("Transkrypcja");
    expect(video.text.toLowerCase()).toContain("biura podróży");
    expect(video.structured["language"]).toBe(REFERENCES.video.language);
    expect(Array.isArray(video.structured["frames"]) ? (video.structured["frames"] as unknown[]).length : 0).toBeGreaterThanOrEqual(3);
    expect(video.text).toContain("Opis klatek");
    rows.push(`film: ${video.text.split("\n").slice(0, 3).join(" | ")}`);

    const info = replies[LANGUAGES.length * 2 + 2] as ToolReply;
    expect(info.isError, info.text).toBe(false);
    expect(info.text).toContain("avi");

    const straightened = replies[LANGUAGES.length * 2 + 3] as ToolReply;
    expect(straightened.isError, straightened.text).toBe(false);
    expect(straightened.text).toContain("prostowanie");
    for (const row of rows) console.log(row);
  }, 1_800_000);

  test("i: poprawiony obraz daje ten sam odczyt tekstu po rozpoznawaniu", async () => {
    const [improved] = await callTools([{ name: "MediaRead", arguments: { action: "enhance", file_path: join(FIXTURES, "scan-rus.jpg"), operations: ["deskew", "denoise", "contrast"] } }]);
    expect(improved?.isError, improved?.text).toBe(false);
    const [read] = await callTools([{ name: "MediaRead", arguments: { action: "ocr", file_path: String(improved?.structured["path"]), languages: ["rus"], max_chars: 20000 } }]);
    expect(read?.isError, read?.text).toBe(false);
    const text = read === undefined ? "" : body(read, "Strony: ");
    expect(characterError(REFERENCES.scans["rus"] ?? "", text), text).toBeLessThanOrEqual(6);
  }, 900_000);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
