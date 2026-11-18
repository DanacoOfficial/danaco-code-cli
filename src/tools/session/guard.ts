// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł maskowania i skrótów podsystemu session. Odpowiada za zastępowanie poświadczeń
// znacznikiem [MASKED] (port reguł mcp_guard.mask) oraz za etag treści (sha256).

import { createHash } from "node:crypto";

// --- Znacznik i wyrażenia rozpoznające poświadczenia ---
/** Zamiennik wstawiany w miejsce poświadczenia. */
const MASK = "[MASKED]";

/** Fragmenty nazw niosących poświadczenie (także polskie), jak `RAW_SECRET_NAME` pierwowzoru. */
const FRAGMENT =
  "[A-Za-z0-9_]*(?:TOKEN|SECRET|SEKRET|KLUCZ|HASLO|HASŁO|PASSWORD|PASSWD|CREDENTIAL|API_?KEY|PRIVATE_KEY|" +
  "AUTH(?:ORIZATION)?(?![A-Za-z]))[A-Za-z0-9_]*";

/** Blok klucza prywatnego PEM (do końca bloku albo końca tekstu). */
const BLOCK = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$(?![\s\S]))/g;
/** Nagłówek Authorization albo Proxy-Authorization z dowolną wartością. */
const AUTH_HEADER = /^(\s*(?:proxy-)?authorization\s*:\s*)(?:(?:bearer|basic|token|digest)\s+)?\S+.*$/gim;
/** Token Bearer poza nagłówkiem. */
const BEARER = /\b(bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
/**
 * Znane formaty tokenów dostawców (JWT, GitHub, OpenAI, AWS, Slack, GitLab, Google, HF, npm,
 * Stripe, SendGrid).
 */
const KNOWN = new RegExp(
  "\\b(?:eyJ[A-Za-z0-9_-]{15,}\\.[A-Za-z0-9_-]{15,}\\.[A-Za-z0-9_-]{5,}|gh[pousr]_[A-Za-z0-9]{20,}|" +
    "github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|xox[abprs]-[A-Za-z0-9-]{10,}|" +
    "glpat-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{35}|hf_[A-Za-z0-9]{30,}|npm_[A-Za-z0-9]{36}|" +
    "(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}|SG\\.[A-Za-z0-9_-]{16,}\\.[A-Za-z0-9_-]{16,})",
  "g",
);
/** Hasło w części userinfo adresu URL. */
const URL_USERINFO = /(\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:)([^\s/@]+)(@)/gi;
/** Hasło albo token podany flagą polecenia. */
const CLI_SECRET = /(--(?:password|passwd|pass|token|secret|api-?key|access-?token|auth-?token)(?:=|\s+))("[^"\n]*"|'[^'\n]*'|[^\s"']+)/gi;
/** Hasło po `-p` w poleceniach klientów baz danych i sshpass. */
const DATABASE_PASSWORD = /(\b(?:mysql|mysqldump|mysqladmin|mariadb|sshpass)\b[^\n|;&]*?\s-p\s?)((?!-)[^\s'"]+)/gi;
/** Nagłówek `x-…-key|token|secret|auth` z wartością. */
const KEY_HEADER = /(\bx-[a-z0-9-]*(?:key|token|secret|auth)[a-z0-9-]*\s*:\s*)([^\s'"]{6,})/gi;
/** Para nazwa=wartość (także `nazwa: wartość`) z nazwą niosącą poświadczenie. */
const PAIR = new RegExp("(\\b" + FRAGMENT + ")([\"']?\\s*[=:]\\s*)(\"[^\"\\n]*\"|'[^'\\n]*'|[^\\s\"',;]+)", "gi");
/** Przyrostki nazw zmiennych wskazujących ścieżkę, a nie sekret. */
const PATH_SUFFIX = /(?:_FILE|_PATH|_PATHS|_DIR|_PLIK|_SCIEZKA|_KATALOG|_TOKENS|_SECRETS)(?:_[A-Z]+)?$/i;
/** Najkrótsza wartość pary traktowana jako sekret. */
const MIN_VALUE = 8;

// --- Maskowanie ---
/**
 * Zamiennik pary nazwa=wartość: wartość krótsza niż 8 znaków (liczba, flaga) i zmienna ze ścieżką
 * nie są sekretem i zostają bez zmian.
 */
function pairReplacement(whole: string, name: string, separator: string, value: string): string {
  const bare = value.replace(/^["']|["']$/g, "");
  if (bare.length < MIN_VALUE || PATH_SUFFIX.test(name)) return whole;
  return name + separator + MASK;
}

/**
 * Zastępuje poświadczenia znacznikiem `[MASKED]` w stałej kolejności reguł: bloki kluczy
 * prywatnych, nagłówki Authorization, Bearer, znane tokeny, dane w URL, hasła w poleceniach,
 * nagłówki z kluczem i pary nazwa=wartość. Pusty tekst wraca bez zmian.
 */
function mask(text: string): string {
  if (!text) return text;
  let result = text.replace(BLOCK, MASK);
  result = result.replace(AUTH_HEADER, (_whole, head: string) => head + MASK);
  result = result.replace(BEARER, (_whole, word: string) => word + " " + MASK);
  result = result.replace(KNOWN, MASK);
  result = result.replace(URL_USERINFO, (_whole, head: string, _value: string, tail: string) => head + MASK + tail);
  result = result.replace(CLI_SECRET, (_whole, head: string) => head + MASK);
  result = result.replace(DATABASE_PASSWORD, (_whole, head: string) => head + MASK);
  result = result.replace(KEY_HEADER, (_whole, head: string) => head + MASK);
  return result.replace(PAIR, (whole, name: string, separator: string, value: string) => pairReplacement(whole, name, separator, value));
}

// --- Skrót treści ---
/**
 * Serializuje wartość JSON deterministycznie: klucze obiektów w porządku leksykalnym, bez odstępów.
 */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return "[" + value.map((item) => stableStringify(item)).join(",") + "]";
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([key, item]) => JSON.stringify(key) + ":" + stableStringify(item));
  return "{" + entries.join(",") + "}";
}

/**
 * Skrót treści: pierwsze `length` znaków sha256 napisu albo struktury JSON (serializowanej
 * deterministycznie). Długość jest ograniczona do przedziału 4–64 jak w pierwowzorze.
 */
function etag(content: unknown, length: number): string {
  const raw = typeof content === "string" ? content : stableStringify(content);
  const size = Math.max(4, Math.min(64, Math.trunc(length)));
  return createHash("sha256").update(raw, "utf8").digest("hex").slice(0, size);
}

/** Czy skrót podany przez wywołującego zgadza się ze skrótem bieżącej treści. */
function isUnchanged(unchangedSince: unknown, current: string): boolean {
  return typeof unchangedSince === "string" && unchangedSince.trim() !== "" && unchangedSince.trim() === current;
}

export { MASK, mask, etag, isUnchanged, stableStringify };
