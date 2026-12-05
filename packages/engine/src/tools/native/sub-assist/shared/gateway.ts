// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/shared/gateway.ts
// Responsibility:   Moduł gateway.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { SpawnOutcome, ToolContext } from "../../core/index.ts";
import { inertText } from "./context.ts";
import { ModelFailure, classifyFailure, requireProfiledRequest } from "./model.ts";
import type { AssistantModel, ModelMessage, ModelReply, ModelRequest, ToolCall } from "./model.ts";
import { ASSISTANT_IDS, profileOf } from "./profile.ts";
import type { AssistSettings } from "./settings.ts";

/** Zmienna Code CLI z limitem tokenów odpowiedzi jednego żądania. */
const TOKENS_VARIABLE = "DANACO_CODE_CLI_ENGINE_MAX_TOKENS";

type Row = Record<string, unknown>;

interface StreamState {
  chunks: string[];
  full: string;
  model: string;
  result: Row | null;
}

const CALL_BLOCK = /<wywolanie\s+narzedzie="([A-Za-z0-9]+)"\s*>([\s\S]*?)<\/wywolanie>/g;

function isRow(value: unknown): value is Row {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function blocksText(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content.map((block) => (isRow(block) && block["type"] === "text" ? String(block["text"] ?? "") : "")).join("");
}

function deltaText(row: Row): string {
  const event = row["event"];
  if (!isRow(event) || event["type"] !== "content_block_delta") return "";
  const delta = event["delta"];
  return isRow(delta) && delta["type"] === "text_delta" ? String(delta["text"] ?? "") : "";
}

/** Przetwarza jeden wiersz strumienia `stream-json` Code CLI. */
function readLine(line: string, state: StreamState, onChunk: (text: string) => void): void {
  let row: unknown;
  try {
    row = JSON.parse(line);
  } catch {
    return;
  }
  if (!isRow(row)) return;
  if (row["type"] === "result") state.result = row;
  if (row["type"] === "assistant" && isRow(row["message"])) {
    state.model = String(row["message"]["model"] ?? state.model);
    state.full += blocksText(row["message"]["content"]);
  }
  if (row["type"] !== "stream_event") return;
  const text = deltaText(row);
  if (text === "") return;
  state.chunks.push(text);
  onChunk(text);
}

/** Wartość atrybutu znacznika bez znaków kończących atrybut albo znacznik. */
function attribute(value: string): string {
  return inertText(value).replace(/"/g, "&quot;");
}

function messageText(message: ModelMessage): string {
  if (message.role === "user") return "<operator>\n" + message.content + "\n</operator>";
  if (message.role === "tool") return '<wynik id="' + attribute(message.tool_call_id) + '" narzedzie="' + attribute(message.name) + '" blad="' + (message.is_error ? "tak" : "nie") + '">\n' + inertText(message.content) + "\n</wynik>";
  const calls = message.tool_calls.map((call) => '<wywolanie narzedzie="' + call.name + '">' + JSON.stringify(call.input) + "</wywolanie>");
  return "<asystent>\n" + [message.content, ...calls].filter((part) => part !== "").join("\n") + "\n</asystent>";
}

/** Treść jednego żądania: kontekst sesji głównej, wykaz narzędzi i rozmowa boczna. */
function transcript(request: ModelRequest): string {
  const tools = request.tools.map((tool) => JSON.stringify(tool)).join("\n");
  return [request.main_context, "<narzedzia>\n" + tools + "\n</narzedzia>", "<rozmowa_boczna>\n" + request.messages.map(messageText).join("\n") + "\n</rozmowa_boczna>"].join("\n\n");
}

/** Wiersz poleceń Code CLI: model z żądania, bez narzędzi własnych Code CLI, jedna tura. */
function gatewayArguments(settings: AssistSettings, request: ModelRequest): string[] {
  return [settings.cliCommand, ...settings.cliArgs, "--model", request.model, "--tools", "", "--max-turns", "1", "--system-prompt", request.system, "--append-system-prompt", request.skill];
}

function inputOf(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw.trim() === "" ? "{}" : raw);
    return isRow(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** Wyodrębnia z odpowiedzi bloki `<wywolanie>`; reszta tekstu pozostaje odpowiedzią. */
function extractCalls(text: string): { text: string; calls: ToolCall[] } {
  const calls: ToolCall[] = [];
  for (const match of text.matchAll(CALL_BLOCK)) calls.push({ id: "call-" + (calls.length + 1), name: match[1] ?? "", input: inputOf(match[2] ?? "") });
  return { text: text.replace(CALL_BLOCK, "").trim(), calls };
}

function failureDetail(text: string, outcome: SpawnOutcome): string {
  const stderr = outcome.stderr.replace(/\s+/g, " ").trim();
  if (text.trim() !== "") return text.trim().slice(0, 300);
  return stderr === "" ? "kod zakończenia " + String(outcome.exitCode ?? outcome.signal) : stderr.slice(0, 300);
}

function replyOf(state: StreamState, outcome: SpawnOutcome): ModelReply {
  if (outcome.stopped) throw new ModelFailure("stopped");
  if (outcome.timedOut) throw new ModelFailure("unavailable", "przekroczono czas odpowiedzi");
  const result = state.result;
  const stated = result === null ? "" : String(result["result"] ?? "");
  const text = stated !== "" ? stated : state.chunks.join("") || state.full;
  if (result === null || result["is_error"] === true || outcome.exitCode !== 0) {
    const detail = failureDetail(text, outcome);
    throw new ModelFailure(classifyFailure(detail), detail);
  }
  if (text.trim() === "") throw new ModelFailure("unavailable", "pusta odpowiedź");
  const extracted = extractCalls(text);
  return { text: extracted.text, tool_calls: extracted.calls, model: state.model };
}

/** Klient modelu wywołujący bramę API przez Code CLI, tak jak program agents. */
function cliModel(context: ToolContext, settings: AssistSettings): AssistantModel {
  return {
    async stream(request, onChunk, signal) {
      requireProfiledRequest(ASSISTANT_IDS.map(profileOf), request);
      const state: StreamState = { chunks: [], full: "", model: "", result: null };
      const outcome = await context.spawn({
        argv: gatewayArguments(settings, request),
        stdin: transcript(request),
        env: { [TOKENS_VARIABLE]: String(request.max_tokens) },
        timeoutMs: settings.turnTimeS * 1000,
        captureChars: 2000,
        signal,
        onLine: (stream, line) => {
          if (stream === "stdout") readLine(line, state, onChunk);
        },
      });
      return replyOf(state, outcome);
    },
  };
}

export { TOKENS_VARIABLE, cliModel, gatewayArguments, transcript, readLine, extractCalls, replyOf };
export type { StreamState };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
