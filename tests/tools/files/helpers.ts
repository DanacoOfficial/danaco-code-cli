// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł pomocniczy testów podsystemu files. Odpowiada za katalog tymczasowy testu, zegar
// wirtualny, kontekst narzędzia z bramką uprawnień, zmienne środowiska grupy TOOLS_FILES oraz
// wywołanie narzędzi przez rejestr z odczytem kodu błędu.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { resolveConfig } from "../../../src/config/index.ts";
import { FILES_TOOLS, registerFiles } from "../../../src/tools/files/index.ts";
import { clearRegistryMemory } from "../../../src/tools/files/state.ts";
import { ToolRegistry } from "../../../src/tools/tool.ts";
import type { PermissionDecision, ToolContext, ToolResult } from "../../../src/tools/tool.ts";
import type { ViewModel } from "../../../src/view/index.ts";
import type { Clock } from "../../../src/shared/index.ts";

// --- Zegar wirtualny ---
/** Zegar testowy: czas ścienny i monotoniczny przesuwane ręcznie; odliczenia bez wątku. */
class TestClock implements Clock {
  #now = 1_700_000_000_000;
  #timers: [number, () => void][] = [];
  /** Czas ścienny w milisekundach. */
  now(): number {
    return this.#now;
  }
  /** Czas monotoniczny, równy ściennemu. */
  monotonicNow(): number {
    return this.#now;
  }
  /** Rejestruje odliczenie; zwraca anulowanie. */
  setTimeout(callback: () => void, ms: number): () => void {
    const entry: [number, () => void] = [this.#now + ms, callback];
    this.#timers.push(entry);
    return () => {
      this.#timers = this.#timers.filter((item) => item !== entry);
    };
  }
  /** Przesuwa czas i wywołuje zaległe odliczenia. */
  advance(ms: number): void {
    this.#now += ms;
    const due = this.#timers.filter(([at]) => at <= this.#now);
    this.#timers = this.#timers.filter(([at]) => at > this.#now);
    for (const [, callback] of due) callback();
  }
}

// --- Środowisko testu ---
/** PATH hosta przekazywany jawnie do środowiska testu. */
const HOST_PATH = process.env["PATH"] ?? "/usr/bin:/bin";

/** Przestrzeń testu: katalog roboczy, kontekst, rejestr, zdarzenia i decyzja bramki. */
class Fixture {
  readonly root: string;
  readonly work: string;
  readonly clock = new TestClock();
  readonly registry = new ToolRegistry();
  readonly emitted: ViewModel[] = [];
  decision: PermissionDecision = { behavior: "allow" };
  readonly permissionRequests: string[] = [];
  readonly env: Record<string, string | undefined>;

  /** Tworzy katalog testu, jawne środowisko i rejestr. */
  constructor() {
    this.root = realpathSync(mkdtempSync(join(tmpdir(), "danaco-files-test-")));
    this.work = join(this.root, "work");
    mkdirSync(this.work);
    this.env = { PATH: HOST_PATH, HOME: join(this.root, "home"), TMPDIR: this.root, DANACO_TOOLS_FILES_STATE_DIR: join(this.root, "state") };
    registerFiles(this.registry);
    clearRegistryMemory();
  }

  /** Ustawia albo usuwa zmienną środowiska kontekstu. */
  setEnv(name: string, value: string | undefined): void {
    if (value === undefined) delete this.env[name];
    else this.env[name] = value;
  }

  /** Zapisuje plik w katalogu roboczym i zwraca jego ścieżkę. */
  put(name: string, data: string | Uint8Array): string {
    const path = join(this.work, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data);
    return path;
  }

  /** Kontekst narzędzia dla sesji testowej. */
  context(session = "sess-files"): ToolContext {
    return {
      config: resolveConfig({}),
      env: this.env,
      clock: this.clock,
      signal: new AbortController().signal,
      cwd: this.work,
      session: { dir: join(this.root, "session"), id: session },
      emit: (view) => {
        this.emitted.push(view);
      },
      permission: async (request) => {
        this.permissionRequests.push(request.tool + ":" + (request.target ?? ""));
        return this.decision;
      },
    };
  }

  /** Wywołuje narzędzie; zwraca wynik albo rzuca błąd narzędzia. */
  async call(name: string, input: Record<string, unknown>, session?: string): Promise<ToolResult> {
    const outcome = await this.registry.call(name, input, this.context(session));
    if (!outcome.ok) throw outcome.error;
    return outcome.value;
  }

  /** Tekst wyniku narzędzia bez pierwszego wiersza `@ etag=…`. */
  async body(name: string, input: Record<string, unknown>, session?: string): Promise<string> {
    return stripEtag((await this.call(name, input, session)).text ?? "");
  }

  /** Kod błędu narzędzia; brak błędu kończy test niepowodzeniem. */
  async errorCode(name: string, input: Record<string, unknown>, session?: string): Promise<string> {
    const outcome = await this.registry.call(name, input, this.context(session));
    if (outcome.ok) throw new Error("expected an error, got: " + (outcome.value.text ?? ""));
    return outcome.error.code;
  }

  /** Pełny błąd narzędzia (kod, komunikat, podpowiedź). */
  async error(name: string, input: Record<string, unknown>, session?: string): Promise<{ code: string; message: string; hint: string }> {
    const outcome = await this.registry.call(name, input, this.context(session));
    if (outcome.ok) throw new Error("expected an error, got: " + (outcome.value.text ?? ""));
    return { code: outcome.error.code, message: outcome.error.message, hint: outcome.error.hint };
  }

  /** Usuwa katalog testu. */
  dispose(): void {
    rmSync(this.root, { recursive: true, force: true });
  }
}

/** Usuwa pierwszy wiersz `@ etag=…` z tekstu wyniku. */
function stripEtag(text: string): string {
  return text.replace(/^@ etag=[0-9a-f]+(\n|$)/, "");
}

/** Czy program jest dostępny w PATH albo katalogu programów. */
function haveProgram(name: string): boolean {
  return Bun.which(name, { PATH: HOST_PATH }) !== null || ["/danaco-nexus/danaco-programs/bin/" + name, "/usr/bin/" + name].some((path) => {
    try {
      return Bun.file(path).size > 0;
    } catch {
      return false;
    }
  });
}

/** Bajty poprawnego PNG o podanych wymiarach (jednolity obraz RGB, dane skompresowane algorytmem deflate). */
function pngBytes(width = 3, height = 2): Uint8Array {
  const crcTable = new Uint32Array(256).map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (data: Uint8Array): number => {
    let c = 0xffffffff;
    for (const byte of data) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (kind: string, data: Uint8Array): Uint8Array => {
    const body = Buffer.concat([Buffer.from(kind, "latin1"), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const raw = Buffer.concat(Array.from({ length: height }, () => Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0x7f)])));
  const idat = Bun.deflateSync(raw);
  const zlibData = Buffer.concat([Buffer.from([0x78, 0x9c]), Buffer.from(idat), adler32(raw)]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", zlibData), chunk("IEND", new Uint8Array())]);
}

/** Suma Adler-32 strumienia zlib. */
function adler32(data: Uint8Array): Buffer {
  let a = 1;
  let b = 0;
  for (const byte of data) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  const out = Buffer.alloc(4);
  out.writeUInt32BE(((b << 16) | a) >>> 0);
  return out;
}

/** Przykładowy notatnik nbformat 4 z trzema komórkami (markdown, code z wyjściami, code pusta). */
function notebookDocument(minor = 5): Record<string, unknown> {
  const cells: Record<string, unknown>[] = [
    { cell_type: "markdown", id: "m1", metadata: {}, source: ["# Title\n", "description"] },
    { cell_type: "code", execution_count: 3, id: "c1", metadata: { collapsed: true }, outputs: [{ name: "stdout", output_type: "stream", text: ["result\n"] }, { data: { "image/png": "A".repeat(4096), "text/plain": ["<Figure>"] }, metadata: {}, output_type: "display_data" }], source: ["print('x')\n", "1 + 1"] },
    { cell_type: "code", execution_count: null, id: "c2", metadata: {}, outputs: [], source: ["y = 2"] },
  ];
  if (minor < 5) for (const cell of cells) delete cell["id"];
  return { cells, metadata: { kernelspec: { language: "python", name: "python3" }, widgets: { a: 1 } }, nbformat: 4, nbformat_minor: minor };
}

export { FILES_TOOLS, Fixture, TestClock, haveProgram, notebookDocument, pngBytes, stripEtag };
