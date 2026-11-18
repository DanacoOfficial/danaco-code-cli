// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł komunikatów trybów pracy: adapter katalogu komunikatów.

import { GROUPS, MODEL_NAME, compose, composeBanner, hasMarker, localize, tag, tagged } from "../messages.ts";
import type { HookMessages } from "../messages.ts";
import { PYTHON_SPACE_CLASS, pythonStrip, render } from "../python-format.ts";
import type { MessageValues } from "../python-format.ts";

/** Katalog komunikatów i zamiana nazw poleceń na bieżące. */
interface NoticeDeps {
  readonly messages: HookMessages;
  readonly modernize: (text: string) => string;
}

/** Dawne znaczniki `[DANACO_CODE_CLI_*_AGENT]` i ich grupy. */
const LEGACY_MARKERS: Readonly<Record<string, string>> = {
  DANACO_CODE_CLI_LOCK_AGENT: "MODE",
  DANACO_CODE_CLI_WORK_AGENT: "GUARD",
  DANACO_CODE_CLI_CHAT_AGENT: "GUARD",
  DANACO_CODE_CLI_SUPERVISION_AGENT: "SUPERVISION",
  DANACO_CODE_CLI_SESSION_AGENT: "SESSION",
  DANACO_CODE_CLI_ACCESS_AGENT: "ACCESS",
  DANACO_CODE_CLI_GATE_AGENT: "RESOURCES",
};

/** Dawny znacznik z białymi znakami po nim. */
const LEGACY = new RegExp("\\[(" + Object.keys(LEGACY_MARKERS).join("|") + ")\\][" + PYTHON_SPACE_CLASS + "]*", "gu");

/** Dawny znacznik na `[DANACO_<GRUPA>_NOTICE] Danaco Agent 5.0:`. */
function normalizeNotice(text: string | null | undefined, group?: string | null): string {
  return (text || "").replace(LEGACY, (_m, marker: string) => `${tag(group || (LEGACY_MARKERS[marker] as string))} ${MODEL_NAME}: `);
}

/** Komunikat klucza z nazwami poleceń w postaci bieżącej. */
function routeNotice(deps: NoticeDeps, key: string, params: MessageValues = {}, group?: string | null): string {
  const convert = (text: string): string => deps.modernize(normalizeNotice(text, group));
  const result = deps.messages.text(key, params);
  const changed = convert(result);
  if (changed !== result) deps.messages.transformPairs(convert);
  return changed;
}

/** Pole wpisu jako tekst. */
function entryText(value: unknown): string {
  if (Array.isArray(value)) return value.map((part) => String(part)).join("\n");
  return typeof value === "string" ? value : "";
}

/** Komunikat z wpisu dla kanału `official` albo `model`; brak wpisu daje `[klucz]`. */
function getNotice(messages: HookMessages, key: string, channel = "official", group?: string | null, values: MessageValues = {}): string {
  const item = messages.entry(key);
  if (Object.keys(item).length === 0) return `[${key}]`;
  const other = channel === "official" ? "model" : "official";
  const english = entryText(item[`${channel}_en`]) || entryText(item[`${other}_en`]);
  const polish = entryText(item[`${channel}_pl`]) || entryText(item[`${other}_pl`]);
  const assemble = channel === "official" ? composeBanner : compose;
  return assemble(group || item["group"] || "GUARD", render(english, localize(values, 0)), render(polish, localize(values, 1)));
}

/** Baner komunikatu. */
function officialNotice(messages: HookMessages, key: string, group?: string | null, values: MessageValues = {}): string {
  return getNotice(messages, key, "official", group, values);
}

/** Tekst komunikatu dla modelu. */
function modelNotice(messages: HookMessages, key: string, group?: string | null, values: MessageValues = {}): string {
  return getNotice(messages, key, "model", group, values);
}

/** Komunikat z wynikiem programu po pustym wierszu. */
function wrapOutput(group: string, english: string, polish: string, output: string): string {
  const body = pythonStrip(output);
  return compose(group, english, polish) + (body ? "\n\n" + body : "");
}

export { GROUPS, MODEL_NAME as MODEL, LEGACY_MARKERS, normalizeNotice, routeNotice, getNotice, officialNotice, modelNotice };
export { wrapOutput, tag, compose, tagged, hasMarker };
export type { NoticeDeps };
