// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Zdarzenia panelu maszyn (rodzaj `vm`) w podglądzie operatora.

import { keyValue, viewModel, withId } from "../../view/index.ts";
import type { KeyValueEntry } from "../../view/index.ts";
import { textArg } from "./arguments.ts";
import { jobId } from "./client.ts";
import { toolName } from "./names.ts";
import type { Call } from "./types.ts";

type PreviewState = "running" | "ok" | "error" | "stopped";

/** Zdarzenie panelu maszyn: narzędzie, stan, cel `pula/zadanie`, skrót wyjścia i pola dodatkowe (zrzut, adres, arkusz). */
interface PreviewEvent {
  kind: "vm";
  tool: string;
  family: "Vm";
  state: PreviewState;
  target: string;
  summary: string;
  screenshot?: string;
  url?: string;
  sheet?: string;
}

const PREVIEW_NODE_ID = "vm-preview";
const URL_PATTERN = /https?:\/\/[^\s"'<>]+/;
const SCREENSHOT_PATTERN = /^screenshot: (.+)$/m;

/** Tekst w jednym wierszu do `limit` znaków; dłuższy jest ucinany na granicy słowa (gdy odstęp leży w drugiej połowie) z wielokropkiem. */
function clipLine(text: string, limit: number): string {
  const flat = text.split(/\s+/).filter((part) => part !== "").join(" ");
  if (flat.length <= limit) return flat;
  const cut = flat.slice(0, Math.max(limit - 1, 1));
  if (cut.slice(Math.floor(limit / 2)).includes(" ")) return cut.slice(0, cut.lastIndexOf(" ")).replace(/[ ,;:—-]+$/, "") + "…";
  return cut + "…";
}

function entriesOf(event: PreviewEvent): KeyValueEntry[] {
  const severity = event.state === "error" ? "error" : event.state === "ok" ? "success" : "info";
  const entries: KeyValueEntry[] = [
    { key: "tool", value: event.tool },
    { key: "state", value: event.state, severity },
    { key: "target", value: event.target },
    { key: "summary", value: event.summary },
  ];
  for (const key of ["screenshot", "url", "sheet"] as const) if (event[key] !== undefined && event[key] !== "") entries.push({ key, value: event[key] });
  return entries;
}

/** Emituje zdarzenie panelu maszyn; przy wyłączonym podglądzie zwraca `undefined`. Cel to `pula/zadanie` albo sama pula. */
function emitPreview(call: Call, state: PreviewState, summary: string, extra: Partial<Pick<PreviewEvent, "screenshot" | "url" | "sheet">> = {}): PreviewEvent | undefined {
  if (!call.runtime.settings.PREVIEW_ENABLED) return undefined;
  const job = jobId(call.input, call.runtime);
  const event: PreviewEvent = { kind: "vm", tool: toolName(call.pool, call.operation), family: "Vm", state, target: job === "" ? call.pool : call.pool + "/" + job, summary };
  for (const key of ["screenshot", "url", "sheet"] as const) if (extra[key] !== undefined && extra[key] !== "") event[key] = extra[key];
  call.ctx.emit(viewModel(withId(keyValue(entriesOf(event)), PREVIEW_NODE_ID)));
  return event;
}

/** Zdarzenie po operacji: `error` przy błędzie, `stopped` po udanym stop, inaczej `ok`; zawiera skrót wyniku oraz zrzut, adres albo plik arkusza. */
function finishPreview(call: Call, text: string, failed: boolean): PreviewEvent | undefined {
  const extra: Partial<Pick<PreviewEvent, "screenshot" | "url" | "sheet">> = {};
  const textMax = call.runtime.settings.TEXT_MAX_CHARS;
  if (call.operation === "screenshot") {
    const found = SCREENSHOT_PATTERN.exec(text);
    extra.screenshot = found?.[1] !== undefined ? found[1].trim() : textArg(call.input, "path", textMax);
  } else if (call.operation === "preview") {
    const found = URL_PATTERN.exec(text);
    extra.url = found === null ? "" : found[0].replace(/[.,;)]+$/, "");
  } else if (call.operation === "sheet") {
    extra.sheet = textArg(call.input, "target", textMax);
  }
  const state: PreviewState = failed ? "error" : call.operation === "stop" ? "stopped" : "ok";
  return emitPreview(call, state, clipLine(text, call.runtime.settings.SUMMARY_CHARS), extra);
}

export { PREVIEW_NODE_ID, clipLine, emitPreview, finishPreview };
export type { PreviewEvent, PreviewState };
