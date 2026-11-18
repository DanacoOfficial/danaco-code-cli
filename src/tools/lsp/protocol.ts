// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł protokołu LSP. Odpowiada za ramki `Content-Length`, parser strumienia przychodzącego,
// zamianę ścieżek na URI i z powrotem, możliwości klienta, bezpieczne ustawienia serwerów oraz
// błąd klienta z kodem.

// --- Błąd klienta LSP ---
/** Błąd klienta: przekroczenie czasu, awaria procesu albo błąd serwera; `code` jak w rdzeniu. */
class LspError extends Error {
  readonly code: string;

  constructor(message: string, code = "internal") {
    super(message);
    this.name = "LspError";
    this.code = code;
  }
}

/** Komunikat JSON-RPC jako słownik pól. */
type Message = Record<string, unknown>;

// --- Ramki Content-Length ---
/** Koduje komunikat do ramki `Content-Length: N\r\n\r\n<body>` w UTF-8. */
function encode(message: Message): Buffer {
  const body = Buffer.from(JSON.stringify(message), "utf-8");
  return Buffer.concat([Buffer.from("Content-Length: " + body.length + "\r\n\r\n", "ascii"), body]);
}

/** Zamienia treść ramki na komunikat; treść niebędąca obiektem JSON daje pusty komunikat. */
function decodeBody(body: Buffer): Message {
  try {
    const parsed: unknown = JSON.parse(body.toString("utf-8"));
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Message) : {};
  } catch {
    return {};
  }
}

/** Długość treści z nagłówków ramki; brak albo niepoprawny nagłówek daje 0. */
function contentLength(headers: string): number {
  for (const line of headers.split("\r\n")) {
    const separator = line.indexOf(":");
    if (separator < 0) continue;
    const name = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    if (name === "content-length" && /^\d+$/.test(value)) return Number(value);
  }
  return 0;
}

/**
 * Parser przyrostowy ramek: `push` dokłada bajty i zwraca komplet komunikatów, które dało się
 * odczytać. Ramka bez `Content-Length` daje pusty komunikat; niekompletna treść czeka na bajty.
 */
class FrameParser {
  #buffer: Buffer = Buffer.alloc(0);

  push(chunk: Buffer): Message[] {
    this.#buffer = Buffer.concat([this.#buffer, chunk]);
    const messages: Message[] = [];
    for (;;) {
      const headerEnd = this.#buffer.indexOf("\r\n\r\n");
      if (headerEnd < 0) return messages;
      const length = contentLength(this.#buffer.subarray(0, headerEnd).toString("ascii"));
      const bodyStart = headerEnd + 4;
      if (length <= 0) {
        this.#buffer = this.#buffer.subarray(bodyStart);
        messages.push({});
        continue;
      }
      if (this.#buffer.length < bodyStart + length) return messages;
      messages.push(decodeBody(this.#buffer.subarray(bodyStart, bodyStart + length)));
      this.#buffer = this.#buffer.subarray(bodyStart + length);
    }
  }
}

/**
 * Odczytuje pierwszą ramkę z gotowego bufora: `null` przy pustym strumieniu albo treści krótszej
 * niż zadeklarowana długość, pusty komunikat przy braku nagłówka albo złym JSON.
 */
function readMessage(data: Buffer): Message | null {
  if (data.length === 0) return null;
  const headerEnd = data.indexOf("\r\n\r\n");
  if (headerEnd < 0) return null;
  const length = contentLength(data.subarray(0, headerEnd).toString("ascii"));
  if (length <= 0) return {};
  const body = data.subarray(headerEnd + 4);
  if (body.length < length) return null;
  return decodeBody(body.subarray(0, length));
}

// --- URI plików ---
/** Ścieżka bezwzględna → URI `file://` z kodowaniem procentowym segmentów. */
function pathToUri(filePath: string): string {
  return Bun.pathToFileURL(filePath).href;
}

/** URI `file://` → ścieżka (zdekodowana); napis bez `file:` wraca bez zmian. */
function uriToPath(uri: string): string {
  if (!uri.startsWith("file:")) return uri;
  try {
    return decodeURIComponent(new URL(uri).pathname);
  } catch {
    return uri;
  }
}

// --- Możliwości klienta i bezpieczne ustawienia serwerów ---
/** Możliwości zgłaszane w `initialize`. */
const CAPABILITIES: Message = {
  textDocument: {
    synchronization: { didSave: false },
    definition: { linkSupport: true },
    references: {},
    hover: { contentFormat: ["markdown", "plaintext"] },
    documentSymbol: { hierarchicalDocumentSymbolSupport: true },
    publishDiagnostics: {},
    diagnostic: { dynamicRegistration: false },
  },
  workspace: { workspaceFolders: true, symbol: {}, configuration: true },
};

/** Ustawienia bez wykonywania kodu projektu, kluczowane nazwą serwera. */
const SAFE_SETTINGS: Readonly<Record<string, Message>> = {
  "rust-analyzer": { cargo: { buildScripts: { enable: false } }, procMacro: { enable: false }, checkOnSave: false },
};

/**
 * Odpowiedź na `workspace/configuration` dla sekcji `serwer.a.b` z bezpiecznych ustawień serwera
 * `name`; brak serwera w tabeli albo brak sekcji daje `null`.
 */
function configurationValue(section: string, name: string): unknown {
  const settings = SAFE_SETTINGS[name];
  const parts = (section ?? "").split(".");
  if (settings === undefined || parts[0] !== name) return null;
  let node: unknown = settings;
  for (const part of parts.slice(1)) {
    if (node === null || typeof node !== "object" || !(part in (node as Message))) return null;
    node = (node as Message)[part];
  }
  return node;
}

export { LspError, FrameParser, encode, readMessage, pathToUri, uriToPath, configurationValue, CAPABILITIES, SAFE_SETTINGS };
export type { Message };
