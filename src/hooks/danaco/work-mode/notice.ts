// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/notice.
//
// Odpowiedzialność: moduł stanowi adapter katalogu komunikatów trybu pracy — normalizuje wycofane
// znaczniki komunikatów, składa treść powiadomień dla kanału oficjalnego oraz dla modelu i aktualizuje
// nazwy poleceń w treści komunikatów.
//
// Zależności: moduł messages (katalog komunikatów i składanie banerów) oraz moduł python-format
// (formatowanie i renderowanie szablonów).
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { GROUPS, MODEL_NAME, compose, composeBanner, hasMarker, localize, tag, tagged } from "../messages.ts";
import type { HookMessages } from "../messages.ts";
import { PYTHON_SPACE_CLASS, pythonStrip, render } from "../python-format.ts";
import type { MessageValues } from "../python-format.ts";

/** Zależności adaptera komunikatów: katalog komunikatów oraz funkcja aktualizująca nazwy poleceń. */
interface NoticeDeps {
  readonly messages: HookMessages;
  readonly modernize: (text: string) => string;
}

/** Wycofane znaczniki `[DANACO_CODE_CLI_*_AGENT]` i ich grupy. */
const LEGACY_MARKERS: Readonly<Record<string, string>> = {
  DANACO_CODE_CLI_LOCK_AGENT: "MODE",
  DANACO_CODE_CLI_WORK_AGENT: "GUARD",
  DANACO_CODE_CLI_CHAT_AGENT: "GUARD",
  DANACO_CODE_CLI_SUPERVISION_AGENT: "SUPERVISION",
  DANACO_CODE_CLI_SESSION_AGENT: "SESSION",
  DANACO_CODE_CLI_ACCESS_AGENT: "ACCESS",
  DANACO_CODE_CLI_GATE_AGENT: "RESOURCES",
};

/** Wycofany znacznik z białymi znakami po nim. */
const LEGACY = new RegExp("\\[(" + Object.keys(LEGACY_MARKERS).join("|") + ")\\][" + PYTHON_SPACE_CLASS + "]*", "gu");

/**
 * Zamienia wycofane znaczniki komunikatów na bieżący format banera powiadomienia.
 *
 * @param text Tekst komunikatu albo wartość pusta.
 * @param group Opcjonalna nazwa grupy znacznika zastępująca grupę wywnioskowaną ze znacznika.
 * @returns Tekst z wycofanymi znacznikami zamienionymi na format bieżący.
 */
function normalizeNotice(text: string | null | undefined, group?: string | null): string {
  return (text || "").replace(LEGACY, (_m, marker: string) => `${tag(group || (LEGACY_MARKERS[marker] as string))} ${MODEL_NAME}: `);
}

/**
 * Wyznacza komunikat o zadanym kluczu z nazwami poleceń doprowadzonymi do postaci bieżącej.
 *
 * @param deps Zależności adaptera komunikatów.
 * @param key Klucz komunikatu.
 * @param params Wartości podstawiane w szablonie komunikatu.
 * @param group Opcjonalna nazwa grupy znacznika.
 * @returns Treść komunikatu z zaktualizowanymi nazwami poleceń.
 * @throws Efekt uboczny: przy zmianie treści aktualizowane są pary komunikatów w katalogu.
 */
function routeNotice(deps: NoticeDeps, key: string, params: MessageValues = {}, group?: string | null): string {
  const convert = (text: string): string => deps.modernize(normalizeNotice(text, group));
  const result = deps.messages.text(key, params);
  const changed = convert(result);
  if (changed !== result) deps.messages.transformPairs(convert);
  return changed;
}

/**
 * Sprowadza wartość pola wpisu komunikatu do tekstu.
 *
 * @param value Wartość pola: tablica fragmentów, łańcuch znaków albo inna wartość.
 * @returns Tekst złożony z fragmentów rozdzielonych znakiem nowego wiersza albo łańcuch pusty.
 */
function entryText(value: unknown): string {
  if (Array.isArray(value)) return value.map((part) => String(part)).join("\n");
  return typeof value === "string" ? value : "";
}

/**
 * Składa treść komunikatu z wpisu katalogu dla wskazanego kanału.
 *
 * @param messages Katalog komunikatów.
 * @param key Klucz komunikatu.
 * @param channel Kanał komunikatu: oficjalny albo kierowany do modelu.
 * @param group Opcjonalna nazwa grupy znacznika.
 * @param values Wartości podstawiane w szablonie komunikatu.
 * @returns Złożona treść komunikatu, a przy braku wpisu etykieta klucza w nawiasach kwadratowych.
 */
function getNotice(messages: HookMessages, key: string, channel = "official", group?: string | null, values: MessageValues = {}): string {
  const item = messages.entry(key);
  if (Object.keys(item).length === 0) return `[${key}]`;
  const other = channel === "official" ? "model" : "official";
  const english = entryText(item[`${channel}_en`]) || entryText(item[`${other}_en`]);
  const polish = entryText(item[`${channel}_pl`]) || entryText(item[`${other}_pl`]);
  const assemble = channel === "official" ? composeBanner : compose;
  return assemble(group || item["group"] || "GUARD", render(english, localize(values, 0)), render(polish, localize(values, 1)));
}

/**
 * Składa treść komunikatu w postaci banera kanału oficjalnego.
 *
 * @param messages Katalog komunikatów.
 * @param key Klucz komunikatu.
 * @param group Opcjonalna nazwa grupy znacznika.
 * @param values Wartości podstawiane w szablonie komunikatu.
 * @returns Treść komunikatu w postaci banera.
 */
function officialNotice(messages: HookMessages, key: string, group?: string | null, values: MessageValues = {}): string {
  return getNotice(messages, key, "official", group, values);
}

/**
 * Składa treść komunikatu kierowaną do modelu.
 *
 * @param messages Katalog komunikatów.
 * @param key Klucz komunikatu.
 * @param group Opcjonalna nazwa grupy znacznika.
 * @param values Wartości podstawiane w szablonie komunikatu.
 * @returns Treść komunikatu w postaci kierowanej do modelu.
 */
function modelNotice(messages: HookMessages, key: string, group?: string | null, values: MessageValues = {}): string {
  return getNotice(messages, key, "model", group, values);
}

/**
 * Składa komunikat złożony z banera oraz wyniku programu oddzielonego pustym wierszem.
 *
 * @param group Nazwa grupy znacznika.
 * @param english Treść komunikatu w języku angielskim.
 * @param polish Treść komunikatu w języku polskim.
 * @param output Wynik programu dołączany po banerze.
 * @returns Złożony komunikat; gdy wynik jest pusty, zwracany jest sam baner.
 */
function wrapOutput(group: string, english: string, polish: string, output: string): string {
  const body = pythonStrip(output);
  return compose(group, english, polish) + (body ? "\n\n" + body : "");
}

export { GROUPS, MODEL_NAME as MODEL, LEGACY_MARKERS, normalizeNotice, routeNotice, getNotice, officialNotice, modelNotice };
export { wrapOutput, tag, compose, tagged, hasMarker };
export type { NoticeDeps };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
