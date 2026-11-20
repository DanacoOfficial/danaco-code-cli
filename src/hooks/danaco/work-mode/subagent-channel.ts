// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/subagent-channel.
//
// Odpowiedzialność: moduł poświadcza nadawcę wiadomości w procesie agenta działającego w tle;
// nadawcę rozstrzyga klucz kanału przekazany w nagłówku wiadomości, a nie sama jej treść,
// a porównanie klucza przebiega w czasie stałym.
//
// Zależności: biblioteka standardowa node:crypto, moduł config (grupy zmiennych) oraz moduły
// gate/python, python-format i python-regex.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { timingSafeEqual } from "node:crypto";
import { defineGroup, readGroup } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import { pyStr, pyTruthy } from "../gate/python.ts";
import { pythonStrip } from "../python-format.ts";
import type { MessageValues } from "../python-format.ts";
import { pythonRegex } from "../python-regex.ts";

/** Grupa zmiennych konfiguracyjnych dostarczająca klucz kanału agenta w tle. */
const SUBAGENT = defineGroup("SUBAGENT", { CHANNEL_KEY: { kind: "optional" } });
/** Grupa zmiennych konfiguracyjnych dostarczająca identyfikator sesji nadrzędnej. */
const PARENT = defineGroup("PARENT", { SESSION: { kind: "optional" } });

/** Zbiór stałych nazywających nadawców wiadomości oraz rozpoznane rodzaje wiadomości. */
const SENDER_MAIN = "Danaco Agent";
const SENDER_OFFICIAL = "Danaco Official";
const KIND_MAIN = "main";
const KIND_OFFICIAL = "official";
const KIND_START = "start";
const KIND_INVALID = "invalid";
const KIND_NONE = "none";

/** Nagłówek stoi w pierwszym wierszu wiadomości; błędny klucz nie daje poświadczenia, ale nagłówek nadal się rozpoznaje. */
const HEADER = pythonRegex(
  "\\A\\s*\\[(?P<sender>Danaco Agent|Danaco Official) \\| sesja (?P<session>[^|\\]\\n]+) \\| " +
    "wiadomość (?P<number>\\d+) \\| klucz (?P<key>[^|\\]\\s]*)\\]",
);

/** Rozpoznany nagłówek wiadomości odwzorowany na pary nazwa pola–wartość. */
type Header = Record<string, string>;
/** Funkcja wyznaczająca treść komunikatu o zadanym kluczu i wartościach szablonu. */
type Route = (key: string, params?: MessageValues) => string;

/** Zależności kanału agenta w tle: środowisko konfiguracji oraz funkcja wyznaczania komunikatów. */
interface ChannelDeps {
  readonly env: EnvSource;
  readonly route: Route;
}

/**
 * Odczytuje klucz kanału agenta w tle z konfiguracji, pozbawiony otaczających białych znaków.
 *
 * @param env Źródło zmiennych konfiguracyjnych.
 * @returns Klucz kanału albo łańcuch pusty, gdy klucz nie jest ustawiony.
 */
function channelKey(env: EnvSource): string {
  return pythonStrip(readGroup(SUBAGENT, env).CHANNEL_KEY ?? "");
}

/**
 * Wyznacza identyfikator sesji nadrzędnej.
 *
 * @param env Źródło zmiennych konfiguracyjnych.
 * @param header Opcjonalny rozpoznany nagłówek wiadomości.
 * @returns Identyfikator sesji nadrzędnej ze zmiennej konfiguracyjnej, a przy jej braku z nagłówka
 *   wiadomości; łańcuch pusty, gdy identyfikatora nie da się ustalić.
 */
function parentSession(env: EnvSource, header?: Header | null): string {
  const fromEnvironment = pythonStrip(readGroup(PARENT, env).SESSION ?? "");
  if (fromEnvironment) return fromEnvironment;
  const session = header?.["session"];
  return pythonStrip(pyTruthy(session) ? pyStr(session) : "");
}

/**
 * Rozpoznaje nagłówek poświadczenia w pierwszym wierszu wiadomości.
 *
 * @param prompt Treść wiadomości albo wartość pusta.
 * @returns Rozpoznany nagłówek jako pary pole–wartość albo wartość null, gdy nagłówka brak.
 */
function parseHeader(prompt: string | null | undefined): Header | null {
  const found = HEADER.exec(prompt ? String(prompt) : "");
  return found?.groups ? { ...found.groups } : null;
}

/**
 * Porównuje klucz podany w nagłówku z kluczem kanału w czasie stałym, odpornym na pomiar czasu.
 *
 * @param env Źródło zmiennych konfiguracyjnych dostarczające klucz kanału.
 * @param given Klucz podany w nagłówku wiadomości.
 * @returns Wartość prawda, gdy oba klucze są niepuste i identyczne; w przeciwnym razie wartość fałsz.
 */
function keyMatches(env: EnvSource, given: string): boolean {
  const expected = Buffer.from(channelKey(env), "utf8");
  const candidate = Buffer.from(given ? String(given) : "", "utf8");
  return expected.length > 0 && candidate.length > 0 && expected.length === candidate.length && timingSafeEqual(expected, candidate);
}

/**
 * Rozstrzyga rodzaj bieżącej wiadomości oraz zwraca jej nagłówek.
 *
 * @param env Źródło zmiennych konfiguracyjnych.
 * @param prompt Treść wiadomości albo wartość pusta.
 * @param firstPrompt Znacznik informujący, że jest to pierwsza wiadomość w sesji.
 * @returns Para złożona z rodzaju wiadomości oraz jej nagłówka. Rodzaj przyjmuje wartość główną albo
 *   oficjalną po zgodnym kluczu, wartość niepoprawną po kluczu niezgodnym, wartość początkową dla
 *   pierwszej wiadomości bez nagłówka, a w pozostałych przypadkach wartość pustą.
 */
function judge(env: EnvSource, prompt: string | null | undefined, firstPrompt: boolean): [string, Header | null] {
  const header = parseHeader(prompt);
  if (header === null) return [firstPrompt ? KIND_START : KIND_NONE, null];
  if (!keyMatches(env, header["key"] as string)) return [KIND_INVALID, header];
  return [header["sender"] === SENDER_MAIN ? KIND_MAIN : KIND_OFFICIAL, header];
}

/**
 * Składa stały blok opisu hierarchii dołączany na początku kontekstu procesu agenta w tle.
 *
 * @param deps Zależności kanału agenta w tle.
 * @param account Nazwa konta związanego z sesją.
 * @returns Złożony tekst opisu hierarchii.
 */
function hierarchyText(deps: ChannelDeps, account: string): string {
  const values: MessageValues = { session: parentSession(deps.env) || "?", account: account || "?", channel_key: channelKey(deps.env) || "?" };
  return ["work_mode.role.subagent_hierarchy", "work_mode.role.subagent_hierarchy_origin", "work_mode.role.subagent_hierarchy_data"]
    .map((key) => deps.route(key, values))
    .join("\n\n");
}

/**
 * Składa tekst poświadczenia nadawcy bieżącej wiadomości.
 *
 * @param deps Zależności kanału agenta w tle.
 * @param kind Rodzaj wiadomości rozstrzygnięty wcześniej.
 * @param account Nazwa konta związanego z sesją.
 * @param header Opcjonalny rozpoznany nagłówek wiadomości.
 * @returns Tekst poświadczenia nadawcy; łańcuch pusty, gdy nadawca nie jest poświadczony.
 */
function attestationText(deps: ChannelDeps, kind: string, account: string, header?: Header | null): string {
  const values: MessageValues = { session: parentSession(deps.env, header) || "?", account: account || "?" };
  if (kind === KIND_MAIN || kind === KIND_START) return deps.route("work_mode.role.subagent_sender_main", values);
  if (kind === KIND_OFFICIAL) return deps.route("work_mode.role.subagent_sender_official", values);
  return "";
}

export {
  SUBAGENT,
  PARENT,
  SENDER_MAIN,
  SENDER_OFFICIAL,
  KIND_MAIN,
  KIND_OFFICIAL,
  KIND_START,
  KIND_INVALID,
  KIND_NONE,
  channelKey,
  parentSession,
  parseHeader,
  keyMatches,
  judge,
  hierarchyText,
  attestationText,
};
export type { ChannelDeps, Header, Route };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
