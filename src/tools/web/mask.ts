// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł maskowania poświadczeń w tekście wyniku (port `mcp_guard.mask`). Odpowiada za zastąpienie
// kluczy prywatnych, nagłówków autoryzacji, znanych tokenów, danych w adresie URL i par
// nazwa=wartość znacznikiem, zanim tekst trafi do modelu albo do dziennika podglądu.

// --- Znacznik i wzorce ---
/** Znacznik wstawiany w miejsce zamaskowanej wartości. */
const MASK = "[MASKED]";

/** Blok klucza prywatnego PEM (także bez wiersza końcowego). */
const BLOCK = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g;
/** Nagłówek Authorization albo Proxy-Authorization na początku wiersza. */
const AUTH_HEADER = /^(\s*(?:proxy-)?authorization\s*:\s*)(?:(?:bearer|basic|token|digest)\s+)?\S+.*$/gim;
/** Token Bearer w dowolnym miejscu tekstu. */
const BEARER = /\b(bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
/** Znane formaty tokenów dostawców: JWT, GitHub, OpenAI, AWS, Slack, Google. */
const KNOWN =
  /\b(?:eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{5,}|gh[pousr]_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35})\b/g;
/** Hasło w części userinfo adresu URL. */
const URL_USERINFO = /(\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:)([^\s/@]+)(@)/gi;
/** Hasło albo token w opcji wiersza poleceń. */
const CLI_SECRET = /(--(?:password|passwd|pass|token|secret|api-?key|access-?token|auth-?token)(?:=|\s+))([^\s'"]+)/gi;
/** Hasło po `-p` w poleceniach klientów baz danych i `sshpass`. */
const DATABASE_PASSWORD = /(\b(?:mysql|mysqldump|mysqladmin|mariadb|sshpass)\b[^\n|;&]*?\s-p\s?)((?!-)[^\s'"]+)/gi;
/** Nagłówek `x-…-key/token/secret/auth` z wartością. */
const KEY_HEADER = /(\bx-[a-z0-9-]*(?:key|token|secret|auth)[a-z0-9-]*\s*:\s*)([^\s'"]{6,})/gi;
/**
 * Para nazwa=wartość, w której nazwa niesie fragment
 * TOKEN/SECRET/PASSWORD/API_KEY/PRIVATE_KEY/AUTH.
 */
const PAIR =
  /(\b[A-Za-z0-9_]*(?:TOKEN|SECRET|SEKRET|KLUCZ|HASLO|HASŁO|PASSWORD|PASSWD|CREDENTIAL|API_?KEY|PRIVATE_KEY|AUTH)[A-Za-z0-9_]*)(["']?\s*[=:]\s*)("[^"\n]*"|'[^'\n]*'|[^\s"',;]+)/gi;
/** Przyrostek nazwy wskazujący ścieżkę albo plik, a nie sekret. */
const PATH_SUFFIX = /(?:_FILE|_PATH|_PATHS|_DIR|_PLIK|_SCIEZKA|_KATALOG|_TOKENS|_SECRETS)(?:_[A-Z]+)?$/i;
/** Najkrótsza wartość pary uznawana za sekret. */
const MIN_VALUE = 8;

// --- Maskowanie ---
/**
 * Zamiennik pary nazwa=wartość: krótkie wartości (liczby, flagi) i zmienne ze ścieżką nie są
 * sekretem i zostają bez zmian.
 */
function pairReplacement(whole: string, name: string, separator: string, value: string): string {
  const bare = value.replace(/^["']|["']$/g, "");
  if (bare.length < MIN_VALUE || PATH_SUFFIX.test(name)) return whole;
  return name + separator + MASK;
}

/**
 * Zastępuje poświadczenia znacznikiem `[MASKED]`: bloki kluczy prywatnych, Authorization/Bearer,
 * znane formaty tokenów, dane w adresie URL, hasła w poleceniach, nagłówki z kluczem oraz pary
 * nazwa=wartość dla nazw niosących TOKEN/SECRET/PASSWORD/API_KEY/PRIVATE_KEY/AUTH. Pusty tekst
 * wraca bez zmian.
 */
function mask(text: string): string {
  if (!text) return text;
  let out = text.replace(BLOCK, MASK);
  out = out.replace(AUTH_HEADER, (_whole, head: string) => head + MASK);
  out = out.replace(BEARER, (_whole, word: string) => word + " " + MASK);
  out = out.replace(KNOWN, MASK);
  out = out.replace(URL_USERINFO, (_whole, head: string, _value: string, tail: string) => head + MASK + tail);
  out = out.replace(CLI_SECRET, (_whole, head: string) => head + MASK);
  out = out.replace(DATABASE_PASSWORD, (_whole, head: string) => head + MASK);
  out = out.replace(KEY_HEADER, (_whole, head: string) => head + MASK);
  return out.replace(PAIR, pairReplacement);
}

export { MASK, mask };
