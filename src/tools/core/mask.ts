// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł maskowania poświadczeń. Odpowiada za zastępowanie kluczy prywatnych, nagłówków
// autoryzacji, tokenów znanych dostawców, danych w adresach URL, haseł w poleceniach i par
// nazwa=wartość znacznikiem; wynik narzędzia dostaje znacznik z rodzajem i listę rodzajów.

import type { CoreRuntime } from "./environment.ts";
import { coreSettings } from "./settings.ts";

// --- Znacznik i rodzaje zamaskowanych treści ---
/** Znacznik zastępujący poświadczenie w dzienniku i nagłówkach. */
const MASK = "[MASKED]";

/** Rodzaj zamaskowanej treści podawany w znaczniku wyniku i w dzienniku bezpieczeństwa. */
type MaskKind =
  | "private key"
  | "authorization header"
  | "Bearer token"
  | "provider token"
  | "credentials in URL"
  | "password in command"
  | "key header"
  | "credential value";

// --- Wzorce poświadczeń w stałej kolejności stosowania ---
/** Blok klucza prywatnego do znacznika końca albo do końca tekstu. */
const BLOCK = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$(?![\s\S]))/g;
/** Wiersz nagłówka `Authorization` albo `Proxy-Authorization` z całą wartością. */
const AUTH_HEADER = /^(\s*(?:proxy-)?authorization\s*:\s*)(?:(?:bearer|basic|token|digest)\s+)?\S+.*$/gim;
/** Token po słowie `bearer`. */
const BEARER = /\b(bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
/** Fragment nazwy niosącej poświadczenie (także nazwy polskie). */
const FRAGMENT =
  "[A-Za-z0-9_]*(?:TOKEN|SECRET|SEKRET|KLUCZ|HASLO|HASŁO|PASSWORD|PASSWD|CREDENTIAL|API_?KEY|PRIVATE_KEY|" +
  "AUTH(?:ORIZATION)?(?![A-Za-z]))[A-Za-z0-9_]*";
/** Para nazwa=wartość z nazwą niosącą poświadczenie. */
const PAIR = new RegExp("(?<name>\\b" + FRAGMENT + ")(?<sep>[\"']?\\s*[=:]\\s*)(?<value>\"[^\"\\n]*\"|'[^'\\n]*'|[^\\s\"',;]+)", "gi");
/**
 * Znane formaty tokenów dostawców: JWT, GitHub, OpenAI, AWS, Slack, GitLab, Google, Hugging Face,
 * npm, Stripe, SendGrid.
 */
const KNOWN = new RegExp(
  "\\b(?:eyJ[A-Za-z0-9_-]{15,}\\.[A-Za-z0-9_-]{15,}\\.[A-Za-z0-9_-]{5,}|gh[pousr]_[A-Za-z0-9]{20,}|" +
    "github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|xox[abprs]-[A-Za-z0-9-]{10,}|" +
    "glpat-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{35}|hf_[A-Za-z0-9]{30,}|npm_[A-Za-z0-9]{36}|" +
    "(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}|SG\\.[A-Za-z0-9_-]{16,}\\.[A-Za-z0-9_-]{16,})",
  "g",
);
/** Hasło w części użytkownika adresu URL. */
const URL_USERINFO = /(?<head>\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:)(?<value>[^\s/@]+)(?<tail>@)/gi;
/** Hasło albo token podany flagą polecenia. */
const CLI_SECRET = /(?<head>--(?:password|passwd|pass|token|secret|api-?key|access-?token|auth-?token)(?:=|\s+))(?<value>"[^"\n]*"|'[^'\n]*'|[^\s"']+)/gi;
/** Hasło klienta bazy danych albo `sshpass` podane flagą `-p`. */
const DATABASE_PASSWORD = /(?<head>\b(?:mysql|mysqldump|mysqladmin|mariadb|sshpass)\b[^\n|;&]*?\s-p\s?)(?<value>(?!-)[^\s'"]+)/gi;
/** Nagłówek HTTP `x-…-key`, `x-…-token`, `x-…-secret`, `x-…-auth`. */
const KEY_HEADER = /(?<head>\bx-[a-z0-9-]*(?:key|token|secret|auth)[a-z0-9-]*\s*:\s*)(?<value>[^\s'"]{6,})/gi;
/** Sufiks nazwy wskazujący ścieżkę albo listę, a nie poświadczenie. */
const PATH_SUFFIX = /(?:_FILE|_PATH|_PATHS|_DIR|_PLIK|_SCIEZKA|_KATALOG|_TOKENS|_SECRETS)(?:_[A-Z]+)?$/i;
/** Odwołanie z kropką (`config.token`) traktowane jako wyrażenie kodu. */
const DOTTED = /^[A-Za-z_]\w*(?:\.\w+)+$/;

// --- Progi długości wartości i reguła pary nazwa=wartość ---
/**
 * Progi: wartość krótsza niż `minValue` w dzienniku i nie dłuższa niż `minResultValue` w wyniku nie
 * jest sekretem.
 */
interface Thresholds {
  minValue: number;
  minResultValue: number;
}

/**
 * Zamiennik pary nazwa=wartość. W wyniku narzędzia (`strict`) maskowane są wartości dłuższe niż
 * próg wyniku, a niecytowane wyrażenia kodu (wywołanie, odwołanie z kropką, podstawienie) nie są
 * zasłaniane; nazwa z sufiksem ścieżki i krótka wartość (liczba, flaga) zostają bez zmian.
 */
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

/** Funkcja budująca zamiennik dopasowania z gotowego znacznika. */
type Builder = (match: RegExpExecArray, marker: string) => string;

/**
 * Zamienia dopasowania wzorca budowanym zamiennikiem; rodzaj trafia do `found` tylko wtedy, gdy
 * zamiennik różni się od dopasowania (para z krótką wartością pozostaje bez zmian).
 */
function apply(kind: MaskKind, pattern: RegExp, build: Builder, source: string, marker: (kind: MaskKind) => string, found: MaskKind[] | null): string {
  let output = "";
  let last = 0;
  pattern.lastIndex = 0;
  for (let match = pattern.exec(source); match !== null; match = pattern.exec(source)) {
    const replacement = build(match, marker(kind));
    if (replacement !== match[0] && found !== null) found.push(kind);
    output += source.slice(last, match.index) + replacement;
    last = match.index + match[0].length;
    if (match[0].length === 0) pattern.lastIndex++;
  }
  return output + source.slice(last);
}

/**
 * Stosuje reguły maskowania w stałej kolejności; `marker(rodzaj)` daje zamiennik, `found` zbiera
 * rodzaje.
 */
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
  return apply("credential value", PAIR, (match, mark) => pairReplacement(match, mark, strict, thresholds), result, marker, found);
}

/** Progi długości z ustawień rdzenia. */
function thresholdsFrom(runtime: CoreRuntime): Thresholds {
  const settings = coreSettings(runtime.env);
  return { minValue: settings.MASK_MIN_VALUE, minResultValue: settings.MASK_MIN_RESULT_VALUE };
}

// --- Maskowanie dziennika, wyniku i struktur ---
/**
 * Zastępuje poświadczenia znacznikiem `[MASKED]`; pusty tekst wraca bez zmian. Używane w
 * dzienniku i nagłówkach żądań.
 */
function mask(text: string, runtime: CoreRuntime): string {
  if (!text) return text;
  return masked(text, () => MASK, false, null, thresholdsFrom(runtime));
}

/**
 * Maskuje treść wyniku narzędzia znacznikiem `[MASKED: <rodzaj>]` i zwraca listę rodzajów
 * (po jednym wpisie na zamaskowany fragment); próg długości wartości pary wynosi 16 znaków.
 */
function maskResult(text: string, runtime: CoreRuntime): [string, MaskKind[]] {
  if (!text) return [text, []];
  const found: MaskKind[] = [];
  return [masked(text, (kind) => "[MASKED: " + kind + "]", true, found, thresholdsFrom(runtime)), found];
}

/**
 * Maskuje poświadczenia w napisach, tablicach i obiektach rekurencyjnie; rodzaje zamaskowanych
 * treści dopisuje do `found`; inne wartości wracają bez zmian.
 */
function maskValue(value: unknown, found: MaskKind[], runtime: CoreRuntime): unknown {
  if (typeof value === "string") {
    const [text, kinds] = maskResult(value, runtime);
    found.push(...kinds);
    return text;
  }
  if (Array.isArray(value)) return value.map((item) => maskValue(item, found, runtime));
  if (typeof value === "object" && value !== null)
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, maskValue(item, found, runtime)]));
  return value;
}

export { MASK, mask, maskResult, maskValue };
export type { MaskKind };
