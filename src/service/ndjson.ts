// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wiersze strumienia trybu usługi: kodowanie wyjścia (jeden obiekt JSON na wiersz), czytanie
// wejścia z limitem długości i oddawaniem sterowania przy seriach oraz rozbiór wiersza wejścia na
// wynik (pominięty, protokół, aktualizacja środowiska, porzucony albo błąd krytyczny kończący
// proces).

import { DanacoError } from "../shared/index.ts";
import type { ServiceConfig } from "./keys.ts";
import type { InputRow, OutputRow, UserInputRow } from "./protocol.ts";

const LINE_SEPARATORS = /\u2028|\u2029/g;

function escapeSeparator(separator: string): string {
  return separator === "\u2028" ? "\\u2028" : "\\u2029";
}

function encodeRow(row: OutputRow | Record<string, unknown>): string {
  return JSON.stringify(row).replace(LINE_SEPARATORS, escapeSeparator) + "\n";
}

interface RowWriter {
  write(row: OutputRow | Record<string, unknown>): void;
}

function createRowWriter(sink: (text: string) => void): RowWriter {
  return { write: (row) => sink(encodeRow(row)) };
}

const UNSAFE_CHARS = /[\u007F-\u009F\u2028\u2029\p{Cf}]/gu;

function escapeChar(char: string): string {
  return char
    .split("")
    .map((unit) => "\\u" + unit.charCodeAt(0).toString(16).padStart(4, "0"))
    .join("");
}

function sanitize(text: string, maxUnits: number, readLimit: number): string {
  const escaped = text.slice(0, readLimit).replace(UNSAFE_CHARS, escapeChar);
  return escaped.length > maxUnits ? escaped.slice(0, maxUnits) : escaped;
}

function quote(text: string, config: ServiceConfig): string {
  const clipped = sanitize(text, config.ERROR_SNIPPET_CHARS, 4096);
  if (text.length <= config.ERROR_SNIPPET_CHARS) return clipped;
  return `${clipped}… [${text.length} chars total]`;
}

function quoteField(value: unknown, config: ServiceConfig): string {
  return typeof value === "string"
    ? sanitize(value, config.ERROR_FIELD_CHARS, 4096)
    : "a non-string error field";
}

function describeInputFailure(line: string, failure: unknown, config: ServiceConfig): string {
  const limit = config.ERROR_TYPE_CHARS;
  const pattern = new RegExp(`"type"\\s*:\\s*"([\\w-]{1,${limit}})"`);
  const type = pattern.exec(line)?.[1] ?? "unknown";
  const name = failure instanceof Error ? failure.name : typeof failure;
  return `Error parsing streaming input line (type=${type}, ${line.length} chars): ${name}`;
}

function oversizeLineMessage(maxChars: number): string {
  const megabytes = Math.round(maxChars / 1024 / 1024);
  return (
    `Error: stream-json input carried over ${megabytes}M characters with no newline. Each ` +
    "stream-json message must be a single newline-terminated JSON line: either the producer is " +
    "not newline-terminating its messages, or one message exceeded this budget."
  );
}

const MISSING_REQUEST_MESSAGE = "Error: Missing request on control_request";

const ENVIRONMENT_NOT_STRINGS =
  "update_environment_variables: variables must be an object of string values";

type ParsedInput =
  | { kind: "ignored" }
  | { kind: "row"; row: InputRow }
  | { kind: "environment"; variables: Record<string, string>; requestId: string | undefined }
  | { kind: "invalid-environment"; requestId: string | undefined; error: string }
  | { kind: "unknown-type"; description: string }
  | { kind: "dropped"; reason: string }
  | { kind: "fatal"; message: string };

const ROW_TYPES: readonly string[] = [
  "user",
  "bash_command",
  "control_request",
  "control_cancel_request",
  "assistant",
  "system",
  "queued_notification",
  "session_notice",
];

function stripBom(text: string): string {
  return text.startsWith("\uFEFF") ? text.slice(1) : text;
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requestIdOf(row: Record<string, unknown>): unknown {
  if ("request_id" in row) return row.request_id;
  const camel = "requestId" in row ? row.requestId : undefined;
  const late = typeof camel === "string" && camel.toLowerCase().startsWith("late-bind-");
  return late ? undefined : camel;
}

function renameRequestId(row: Record<string, unknown>): void {
  if (!("requestId" in row) || "request_id" in row) return;
  const id = requestIdOf(row);
  delete row.requestId;
  if (id !== undefined) row.request_id = id;
}

function normalizeRequestIds(row: unknown): unknown {
  if (!isPlainObject(row)) return row;
  renameRequestId(row);
  if (isPlainObject(row.response)) renameRequestId(row.response);
  return row;
}

function describeType(type: unknown, config: ServiceConfig): string {
  return typeof type === "string" ? quote(type, config) : `(a value of JSON type ${typeof type})`;
}

function parseEnvironment(row: Record<string, unknown>): ParsedInput {
  const requestId =
    typeof row.request_id === "string" && row.request_id !== "" ? row.request_id : undefined;
  const variables = row.variables;
  const valid = isPlainObject(variables) && Object.values(variables).every(isString);
  if (!valid) return { kind: "invalid-environment", requestId, error: ENVIRONMENT_NOT_STRINGS };
  return { kind: "environment", variables: variables as Record<string, string>, requestId };
}

function parseControlResponse(row: Record<string, unknown>): ParsedInput {
  if (!isPlainObject(row.response)) {
    return { kind: "dropped", reason: "dropped control_response with malformed response payload" };
  }
  return { kind: "row", row: row as unknown as InputRow };
}

function parseUser(row: Record<string, unknown>, config: ServiceConfig): ParsedInput {
  const message = isPlainObject(row.message) ? row.message : undefined;
  if (message?.role !== "user") {
    const shown = quote(String(message?.role), config);
    return { kind: "fatal", message: `Error: Expected message role 'user', got '${shown}'` };
  }
  return { kind: "row", row: row as unknown as UserInputRow };
}

function parseTypedRow(
  type: string,
  row: Record<string, unknown>,
  config: ServiceConfig,
): ParsedInput {
  if (type === "control_request") {
    if (!row.request) return fatal(MISSING_REQUEST_MESSAGE);
    return { kind: "row", row: row as unknown as InputRow };
  }
  if (type === "control_cancel_request") {
    return typeof row.request_id === "string"
      ? { kind: "row", row: row as unknown as InputRow }
      : { kind: "ignored" };
  }
  if (type === "user") return parseUser(row, config);
  return { kind: "row", row: row as unknown as InputRow };
}

function fatal(message: string): ParsedInput {
  return { kind: "fatal", message };
}

function parseInputLine(line: string, config: ServiceConfig): ParsedInput {
  if (!line.trim()) return { kind: "ignored" };
  const text = stripBom(line);
  try {
    const row = normalizeRequestIds(JSON.parse(text)) as Record<string, unknown>;
    const type = row.type;
    if (type === "keep_alive") return { kind: "ignored" };
    if (type === "update_environment_variables") return parseEnvironment(row);
    if (type === "control_response") return parseControlResponse(row);
    if (typeof type !== "string" || !ROW_TYPES.includes(type)) {
      return { kind: "unknown-type", description: describeType(type, config) };
    }
    return parseTypedRow(type, row, config);
  } catch (failure) {
    return fatal(describeInputFailure(text, failure, config));
  }
}

type InputSource = AsyncIterable<string | Uint8Array>;

function yieldTurn(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

interface ReaderOptions {
  yieldTurn?: () => Promise<void>;
}

class InputFatalError extends DanacoError {
  constructor(message: string) {
    super("ERR_SERVICE_INPUT", message);
  }
}

async function* readInputLines(
  input: InputSource,
  config: ServiceConfig,
  options: ReaderOptions = {},
): AsyncGenerator<string> {
  const turn = options.yieldTurn ?? yieldTurn;
  const decoder = new TextDecoder();
  let buffer = "";
  let burstLines = 0;
  let burstChars = 0;
  for await (const chunk of input) {
    buffer += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
    for (let end = buffer.indexOf("\n"); end !== -1; end = buffer.indexOf("\n")) {
      if (burstLines >= config.READ_BURST_LINES || burstChars >= config.READ_BURST_CHARS) {
        await turn();
        burstLines = 0;
        burstChars = 0;
      }
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      burstLines++;
      burstChars += line.length;
      yield line;
    }
    if (buffer.length > config.MAX_LINE_CHARS) {
      throw new InputFatalError(oversizeLineMessage(config.MAX_LINE_CHARS));
    }
  }
  buffer += decoder.decode();
  if (buffer) yield buffer;
}

export {
  MISSING_REQUEST_MESSAGE,
  ENVIRONMENT_NOT_STRINGS,
  InputFatalError,
  encodeRow,
  createRowWriter,
  quote,
  quoteField,
  describeInputFailure,
  oversizeLineMessage,
  stripBom,
  normalizeRequestIds,
  parseInputLine,
  readInputLines,
};
export type { RowWriter, ParsedInput, InputSource, ReaderOptions };
