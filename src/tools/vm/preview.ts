// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł podglądu operatora dla narzędzi vm. Odpowiada za zdarzenia panelu maszyn (rodzaj `vm`):
// stan sesji, cel `pula/zadanie`, skrót wyjścia klienta i pola dodatkowe zrzutu, arkusza i adresu.

import { keyValue, viewModel, withId } from "../../view/index.ts";
import type { KeyValueEntry } from "../../view/index.ts";
import { textArg } from "./arguments.ts";
import { jobId } from "./client.ts";
import { toolName } from "./names.ts";
import type { Call } from "./types.ts";

// --- Zdarzenie panelu maszyn ---
/** Stan sesji w panelu maszyn. */
type PreviewState = "running" | "ok" | "error" | "stopped";

/**
 * Zdarzenie panelu maszyn: narzędzie, rodzina `Vm`, stan, cel `pula/zadanie`, skrót wyjścia
 * oraz pola dodatkowe: ścieżka zrzutu, adres podglądu, cel arkusza.
 */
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

/** Identyfikator węzła widoku zdarzeń panelu maszyn. */
const PREVIEW_NODE_ID = "vm-preview";
/** Wzorzec pierwszego adresu http w wyjściu podglądu. */
const URL_PATTERN = /https?:\/\/[^\s"'<>]+/;
/** Wzorzec wiersza ze ścieżką zrzutu w wyniku. */
const SCREENSHOT_PATTERN = /^screenshot: (.+)$/m;

// --- Skrót tekstu do jednego wiersza ---
/**
 * Tekst w jednym wierszu, najwyżej `limit` znaków; dłuższy ucięty na granicy słowa (gdy odstęp
 * leży w drugiej połowie) z wielokropkiem.
 */
function clipLine(text: string, limit: number): string {
  const flat = text.split(/\s+/).filter((part) => part !== "").join(" ");
  if (flat.length <= limit) return flat;
  const cut = flat.slice(0, Math.max(limit - 1, 1));
  if (cut.slice(Math.floor(limit / 2)).includes(" ")) return cut.slice(0, cut.lastIndexOf(" ")).replace(/[ ,;:—-]+$/, "") + "…";
  return cut + "…";
}

// --- Emisja zdarzeń ---
/** Zamienia zdarzenie na wpisy widoku klucz–wartość, pomijając pola puste. */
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

/**
 * Emituje zdarzenie panelu maszyn przez kanał widoków kontekstu; przy wyłączonym podglądzie
 * zwraca `undefined` i nic nie emituje. Cel to `pula/zadanie` albo sama pula bez zadania.
 */
function emitPreview(call: Call, state: PreviewState, summary: string, extra: Partial<Pick<PreviewEvent, "screenshot" | "url" | "sheet">> = {}): PreviewEvent | undefined {
  if (!call.runtime.settings.PREVIEW_ENABLED) return undefined;
  const job = jobId(call.input, call.runtime);
  const event: PreviewEvent = { kind: "vm", tool: toolName(call.pool, call.operation), family: "Vm", state, target: job === "" ? call.pool : call.pool + "/" + job, summary };
  for (const key of ["screenshot", "url", "sheet"] as const) if (extra[key] !== undefined && extra[key] !== "") event[key] = extra[key];
  call.ctx.emit(viewModel(withId(keyValue(entriesOf(event)), PREVIEW_NODE_ID)));
  return event;
}

/**
 * Zdarzenie po wykonaniu operacji: stan `error` przy błędzie, `stopped` po udanym stop, inaczej
 * `ok`; skrót tekstu wyniku oraz ścieżka zrzutu, adres podglądu albo plik arkusza zależnie od
 * operacji.
 */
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
