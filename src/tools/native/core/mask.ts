// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: mask (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł wykrywa i maskuje dane poufne w tekście oraz w strukturach danych,
//   zastępując je znacznikiem opisującym rozpoznany rodzaj. Rozpoznaje klucze prywatne, nagłówki
//   autoryzacji, tokeny dostawców, poświadczenia w adresach URL, hasła w poleceniach oraz pary
//   nazwa-wartość i wiersze plików środowiska o nazwach wskazujących poświadczenie.
// Zależności: ustawienia rdzenia z modułu ustawień, z których moduł korzysta wyłącznie z progów
//   długości wartości maskowanej.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { CoreSettings } from "./settings.ts";

/** Progi długości wartości maskowanej; w testach wystarcza `DEFAULTS` z ustawień. */
type MaskSettings = Pick<CoreSettings, "maskMinValue" | "maskMinResultValue">;

const MARKER_WORD = "ZAMASKOWANO";

/** Rozpoznawany rodzaj danych poufnych, wyznaczający etykietę znacznika maskowania. */
type MaskKind =
  | "private key"
  | "authorization header"
  | "Bearer token"
  | "provider token"
  | "credentials in URL"
  | "password in command"
  | "key header"
  | "credential value";

/** Polskie nazwy rodzajów sekretu używane w znacznikach. */
const MASK_LABELS: Readonly<Record<MaskKind, string>> = {
  "private key": "klucz prywatny",
  "authorization header": "nagłówek autoryzacji",
  "Bearer token": "token Bearer",
  "provider token": "token dostawcy",
  "credentials in URL": "poświadczenia w adresie URL",
  "password in command": "hasło w poleceniu",
  "key header": "nagłówek z kluczem",
  "credential value": "wartość poświadczenia",
};

/** Znacznik maskowania: `[ZAMASKOWANO: rodzaj]`; rodzaj spoza listy jest użyty dosłownie, a bez rodzaju znacznik go nie zawiera. */
function maskMarker(kind?: string): string {
  if (kind === undefined || kind === "") return "[" + MARKER_WORD + "]";
  return "[" + MARKER_WORD + ": " + ((MASK_LABELS as Record<string, string>)[kind] ?? kind) + "]";
}

const BLOCK = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$(?![\s\S]))/g;
const AUTH_HEADER = /^(\s*(?:proxy-)?authorization\s*:\s*)(?:(?:bearer|basic|token|digest)\s+)?\S+.*$/gim;
const BEARER = /\b(bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const FRAGMENT =
  "[A-Za-z0-9_]*(?:TOKEN|SECRET|SEKRET|KLUCZ|HASLO|HASŁO|PASSWORD|PASSWD|CREDENTIAL|API_?KEY|PRIVATE_KEY|" +
  "AUTH(?:ORIZATION)?(?![A-Za-z]))[A-Za-z0-9_]*";
const PAIR = new RegExp("(?<name>\\b" + FRAGMENT + ")(?<sep>[\"']?\\s*[=:]\\s*)(?<value>\"[^\"\\n]*\"|'[^'\\n]*'|[^\\s\"',;]+)", "gi");
const KNOWN = new RegExp(
  "\\b(?:eyJ[A-Za-z0-9_-]{15,}\\.[A-Za-z0-9_-]{15,}\\.[A-Za-z0-9_-]{5,}|gh[pousr]_[A-Za-z0-9]{20,}|" +
    "github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|xox[abprs]-[A-Za-z0-9-]{10,}|" +
    "glpat-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{35}|hf_[A-Za-z0-9]{30,}|npm_[A-Za-z0-9]{36}|" +
    "(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}|SG\\.[A-Za-z0-9_-]{16,}\\.[A-Za-z0-9_-]{16,})",
  "g",
);
const URL_USERINFO = /(?<head>\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:)(?<value>[^\s/@]+)(?<tail>@)/gi;
const CLI_SECRET = /(?<head>--(?:password|passwd|pass|token|secret|api-?key|access-?token|auth-?token)(?:=|\s+))(?<value>"[^"\n]*"|'[^'\n]*'|[^\s"']+)/gi;
const DATABASE_PASSWORD = /(?<head>\b(?:mysql|mysqldump|mysqladmin|mariadb|sshpass)\b[^\n|;&]*?\s-p\s?)(?<value>(?!-)[^\s'"]+)/gi;
const KEY_HEADER = /(?<head>\bx-[a-z0-9-]*(?:key|token|secret|auth)[a-z0-9-]*\s*:\s*)(?<value>[^\s'"]{6,})/gi;
/** Wiersz pliku środowiska (`DB_PASSWORD=wartość`): nazwa wielkimi literami i znak równości bez odstępów; próg długości wyniku go nie obejmuje. */
const ENV_LINE = /(?<head>(?<![A-Za-z0-9_])[A-Z][A-Z0-9_]*(?:PASSWORD|PASSWD|SECRET|SEKRET|HASLO|TOKEN|API_?KEY|PRIVATE_KEY|CREDENTIAL)[A-Z0-9_]*=)(?<value>"[^"\n]{6,}"|'[^'\n]{6,}'|[^\s"',;\\$()<>{}[\]]{6,})/g;
const PLAIN_VALUE = /^["']?(?:\d+(?:\.\d+)?|true|false|null|none|yes|no)["']?$/i;

function envReplacement(match: RegExpExecArray, marker: string): string {
  const head = match.groups?.["head"] ?? "";
  const value = match.groups?.["value"] ?? "";
  return PATH_SUFFIX.test(head.slice(0, -1)) || PLAIN_VALUE.test(value) || DOTTED.test(value) ? match[0] : head + marker;
}

const PATH_SUFFIX = /(?:_FILE|_PATH|_PATHS|_DIR|_PLIK|_SCIEZKA|_KATALOG|_TOKENS|_SECRETS)(?:_[A-Z]+)?$/i;
const DOTTED = /^[A-Za-z_]\w*(?:\.\w+)+$/;

interface Thresholds {
  minValue: number;
  minResultValue: number;
}

function pairReplacement(match: RegExpExecArray, marker: string, strict: boolean, thresholds: Thresholds): string {
  const groups = match.groups ?? {};
  const name = groups["name"] ?? "";
  const value = groups["value"] ?? "";
  const bare = value.replace(/^["']+|["']+$/g, "");
  const quoted = bare !== value;
  const tooShort = strict ? bare.length <= thresholds.minResultValue : bare.length < thresholds.minValue;
  const codeExpression = strict && !quoted && (/[()$<>{}[\]]/.test(bare) || DOTTED.test(bare));
  if (tooShort || codeExpression || PATH_SUFFIX.test(name)) return match[0];
  return name + (groups["sep"] ?? "") + marker;
}

type Builder = (match: RegExpExecArray, marker: string) => string;

function apply(kind: MaskKind, pattern: RegExp, build: Builder, source: string, marker: (kind: MaskKind) => string, found: MaskKind[] | null): string {
  let output = "";
  let last = 0;
  pattern.lastIndex = 0;
  for (let match = pattern.exec(source); match !== null; match = pattern.exec(source)) {
    const replacement = match[0].includes("[" + MARKER_WORD) ? match[0] : build(match, marker(kind));
    if (replacement !== match[0] && found !== null) found.push(kind);
    output += source.slice(last, match.index) + replacement;
    last = match.index + match[0].length;
    if (match[0].length === 0) pattern.lastIndex++;
  }
  return output + source.slice(last);
}

function masked(text: string, marker: (kind: MaskKind) => string, strict: boolean, found: MaskKind[] | null, thresholds: Thresholds): string {
  let result = text;
  result = apply("private key", BLOCK, (_match, mark) => mark, result, marker, found);
  result = apply("authorization header", AUTH_HEADER, (match, mark) => (match[1] ?? "") + mark, result, marker, found);
  result = apply("Bearer token", BEARER, (match, mark) => (match[1] ?? "") + " " + mark, result, marker, found);
  result = apply("provider token", KNOWN, (_match, mark) => mark, result, marker, found);
  result = apply("credentials in URL", URL_USERINFO, (match, mark) => (match.groups?.["head"] ?? "") + mark + (match.groups?.["tail"] ?? ""), result, marker, found);
  result = apply("password in command", CLI_SECRET, (match, mark) => (match.groups?.["head"] ?? "") + mark, result, marker, found);
  result = apply("password in command", DATABASE_PASSWORD, (match, mark) => (match.groups?.["head"] ?? "") + mark, result, marker, found);
  result = apply("key header", KEY_HEADER, (match, mark) => (match.groups?.["head"] ?? "") + mark, result, marker, found);
  result = apply("credential value", ENV_LINE, envReplacement, result, marker, found);
  return apply("credential value", PAIR, (match, mark) => pairReplacement(match, mark, strict, thresholds), result, marker, found);
}

function thresholdsFrom(settings: MaskSettings): Thresholds {
  return { minValue: settings.maskMinValue, minResultValue: settings.maskMinResultValue };
}

/**
 * Maskuje dane poufne w tekście z zastosowaniem łagodniejszego progu długości właściwego dla treści
 * wejściowej, na przykład argumentów polecenia.
 *
 * @param text Tekst poddawany maskowaniu.
 * @param settings Progi długości wartości maskowanej.
 * @returns Tekst z zamaskowanymi danymi poufnymi.
 */
function mask(text: string, settings: MaskSettings): string {
  if (!text) return text;
  return masked(text, maskMarker, false, null, thresholdsFrom(settings));
}

/**
 * Maskuje dane poufne w wyniku narzędzia, stosując ostrzejszy próg długości i zwracając wykryte rodzaje.
 *
 * @param text Tekst wyniku poddawany maskowaniu.
 * @param settings Progi długości wartości maskowanej.
 * @returns Para zawierająca tekst po maskowaniu oraz listę wykrytych rodzajów danych poufnych.
 */
function maskResult(text: string, settings: MaskSettings): [string, MaskKind[]] {
  if (!text) return [text, []];
  const found: MaskKind[] = [];
  return [masked(text, maskMarker, true, found, thresholdsFrom(settings)), found];
}

/**
 * Maskuje dane poufne w dowolnej wartości, przechodząc rekurencyjnie napisy, tablice i obiekty, oraz
 * dopisuje wykryte rodzaje do przekazanego zbiornika.
 *
 * @param value Wartość poddawana maskowaniu.
 * @param found Zbiornik, do którego dopisywane są wykryte rodzaje danych poufnych.
 * @param settings Progi długości wartości maskowanej.
 * @returns Wartość o tej samej strukturze z zamaskowanymi danymi poufnymi.
 */
function maskValue(value: unknown, found: MaskKind[], settings: MaskSettings): unknown {
  if (typeof value === "string") {
    const [text, kinds] = maskResult(value, settings);
    found.push(...kinds);
    return text;
  }
  if (Array.isArray(value)) return value.map((item) => maskValue(item, found, settings));
  if (typeof value === "object" && value !== null)
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, maskValue(item, found, settings)]));
  return value;
}

export { MASK_LABELS, maskMarker, mask, maskResult, maskValue };
export type { MaskKind, MaskSettings };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
