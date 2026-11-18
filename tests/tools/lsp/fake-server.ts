// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Serwer LSP próbny po stdio używany w testach: stałe odpowiedzi, diagnostyka po otwarciu
// dokumentu, odpowiedzi na żądania serwera i tryby awarii (plik JSON z opcjami).

import * as fs from "node:fs";

/** Komunikat JSON-RPC. */
type Message = Record<string, unknown>;

/** Opcje trybu pracy z pliku JSON (pierwszy argument). */
const CONFIG: Record<string, unknown> = {};
/** Otwarte dokumenty: URI → treść. */
const OPENED = new Map<string, string>();
/** Odpowiedzi klienta na żądania serwera w kolejności nadejścia. */
const ANSWERS: unknown[] = [];
/** Opcje inicjalizacji przekazane przez klienta. */
let initOptions: unknown = null;

/** Wartość opcji trybu pracy. */
function option(name: string): string {
  return String(CONFIG[name] ?? "");
}

/** Wysyła ramkę na stdout. */
function send(message: Message): void {
  const body = Buffer.from(JSON.stringify(message), "utf-8");
  fs.writeSync(1, Buffer.concat([Buffer.from("Content-Length: " + body.length + "\r\n\r\n"), body]));
}

/** Lokalizacja w jednym wierszu. */
function location(uri: string, line: number, start: number, end: number): Message {
  return { uri, range: { start: { line, character: start }, end: { line, character: end } } };
}

/** Obsługuje jeden komunikat klienta. */
function handle(message: Message): void {
  const method = message["method"];
  const id = message["id"];
  const params = (message["params"] ?? {}) as Message;
  if (method === undefined) {
    ANSWERS.push(message["result"]);
    return;
  }
  const uri = String(((params["textDocument"] ?? {}) as Message)["uri"] ?? "");
  const position = (params["position"] ?? {}) as Message;
  switch (method) {
    case "initialize":
      initOptions = params["initializationOptions"] ?? null;
      send({ jsonrpc: "2.0", id, result: { capabilities: { hoverProvider: true, definitionProvider: true } } });
      if (option("mode") === "crash") process.exit(3);
      break;
    case "initialized":
      send({ jsonrpc: "2.0", id: 900, method: "workspace/configuration", params: { items: [{}, {}] } });
      send({ jsonrpc: "2.0", id: 901, method: "window/workDoneProgress/create", params: { token: 1 } });
      send({ jsonrpc: "2.0", id: 902, method: "workspace/configuration", params: { items: [{ section: "rust-analyzer.procMacro" }, { section: "other" }] } });
      if (option("mode") === "mute") Bun.sleepSync(120_000);
      break;
    case "textDocument/didOpen":
      OPENED.set(uri, String((params["textDocument"] as Message)["text"]));
      send({ jsonrpc: "2.0", method: "textDocument/publishDiagnostics", params: { uri, diagnostics: [{ range: { start: { line: 0, character: 2 }, end: { line: 0, character: 5 } }, severity: 2, message: "notice", source: "fake", code: 7 }] } });
      break;
    case "textDocument/didChange":
      OPENED.set(uri, String(((params["contentChanges"] as Message[])[0] ?? {})["text"]));
      send({ jsonrpc: "2.0", method: "textDocument/publishDiagnostics", params: { uri, diagnostics: [] } });
      break;
    case "textDocument/definition": {
      const line = Number(position["line"]);
      if (line === 77) return;
      const foreign = option("foreign_uri");
      const found = foreign && line === 10 ? [location(foreign, 0, 4, 9)] : [location(uri, 0, 4, 9)];
      send({ jsonrpc: "2.0", id, result: line === 50 ? null : found });
      break;
    }
    case "textDocument/references": {
      const extra = option("foreign_uri") ? [location(option("foreign_uri"), 0, 4, 9)] : [];
      send({ jsonrpc: "2.0", id, result: [location(uri, 0, 4, 9), location(uri, 1, 0, 3), ...extra] });
      break;
    }
    case "textDocument/hover":
      if (Number(position["line"]) === 99) send({ jsonrpc: "2.0", id, error: { code: -32603, message: "boom" } });
      else send({ jsonrpc: "2.0", id, result: { contents: [{ language: "python", value: "def x()" }, "description"] } });
      break;
    case "textDocument/documentSymbol":
      send({
        jsonrpc: "2.0",
        id,
        result: [{
          name: "Outer", kind: 5,
          range: { start: { line: 0, character: 0 }, end: { line: 4, character: 0 } },
          selectionRange: { start: { line: 0, character: 6 }, end: { line: 0, character: 11 } },
          children: [{ name: "inner", kind: 6, detail: "(self)", range: { start: { line: 1, character: 0 }, end: { line: 2, character: 0 } }, selectionRange: { start: { line: 1, character: 4 }, end: { line: 1, character: 9 } } }],
        }],
      });
      break;
    case "workspace/symbol": {
      const first = OPENED.keys().next().value ?? "file:///none.py";
      const query = String(params["query"]);
      const symbols: Message[] = [{ name: query, kind: 12, containerName: "mod", location: location(first, 0, 0, 3) }];
      if (option("foreign_uri")) symbols.push({ name: query + "_foreign", kind: 12, containerName: "mod", location: location(option("foreign_uri"), 0, 0, 3) });
      send({ jsonrpc: "2.0", id, result: symbols });
      break;
    }
    case "fake/state":
      send({ jsonrpc: "2.0", id, result: { answers: ANSWERS, texts: [...OPENED.values()], init: initOptions } });
      break;
    case "shutdown":
      send({ jsonrpc: "2.0", id, result: null });
      break;
    case "exit":
      process.exit(0);
      break;
    default:
      if (id !== undefined) send({ jsonrpc: "2.0", id, error: { code: -32601, message: "unknown" } });
  }
}

/** Pętla główna: odczyt ramek ze stdin. */
function main(): void {
  if (process.argv[2]) Object.assign(CONFIG, JSON.parse(fs.readFileSync(process.argv[2], "utf-8")) as Record<string, unknown>);
  const pidfile = option("child_pidfile");
  if (pidfile) {
    const child = Bun.spawn([process.execPath, "-e", "setTimeout(() => {}, 90000)"], { stdout: "ignore", stderr: "ignore" });
    fs.writeFileSync(pidfile, String(child.pid));
  }
  let buffer = Buffer.alloc(0);
  process.stdin.on("data", (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const headerEnd = buffer.indexOf("\r\n\r\n");
      if (headerEnd < 0) return;
      const header = buffer.subarray(0, headerEnd).toString("ascii");
      const match = /content-length:\s*(\d+)/i.exec(header);
      const length = match ? Number(match[1]) : 0;
      if (buffer.length < headerEnd + 4 + length) return;
      const body = buffer.subarray(headerEnd + 4, headerEnd + 4 + length);
      buffer = buffer.subarray(headerEnd + 4 + length);
      handle(JSON.parse(body.toString("utf-8")) as Message);
    }
  });
  process.stdin.on("end", () => process.exit(0));
}

main();
