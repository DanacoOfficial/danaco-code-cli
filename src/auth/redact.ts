// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł redakcji sekretów. Odpowiada za maskowanie tokenów Bearer, ciągów rodziny tokenów
// dostawcy i nagłówków sekretnych w tekście logów i widoków — token nigdy nie trafia do logu.

// --- Wzorce sekretów i maska ---
/** Przedrostek rodziny tokenów dostawcy; składany z części, aby plik nie zawierał go dosłownie. */
const TOKEN_FAMILY = "sk-" + "ant-";

/** Nazwy nagłówków, których wartość jest sekretem w całości. */
const SECRET_HEADERS: ReadonlySet<string> = new Set(["authorization", "x-api-key", "proxy-authorization", "cookie", "set-cookie"]);

/** Wzorzec tokenu po słowie Bearer. */
const BEARER = /\b(Bearer)\s+([A-Za-z0-9._~+\/=-]{8,})/g;

/** Wzorzec ciągu zaczynającego się od przedrostka rodziny tokenów. */
const FAMILY = new RegExp(TOKEN_FAMILY + "[A-Za-z0-9._~+\\/=-]{8,}", "g");

/** Zwraca maskę sekretu: stały znacznik z długością oryginału, bez żadnego jego znaku. */
function mask(secret: string): string {
  return `[redacted:${secret.length}]`;
}

// --- Redakcja tekstu i nagłówków ---
/** Maskuje w tekście tokeny po słowie Bearer oraz ciągi rodziny tokenów; reszta bez zmian. */
function redactSecrets(text: string): string {
  return text.replace(BEARER, (_match, scheme: string, token: string) => `${scheme} ${mask(token)}`).replace(FAMILY, (token) => mask(token));
}

/**
 * Zwraca kopię nagłówków: wartości nagłówków sekretnych (także `x-danaco-credential*`) są
 * maskowane w całości, pozostałe przechodzą przez redakcję tekstu.
 */
function redactHeaders(headers: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    result[name] = SECRET_HEADERS.has(lower) || lower.startsWith("x-danaco-credential") ? mask(value) : redactSecrets(value);
  }
  return result;
}

export { TOKEN_FAMILY, mask, redactSecrets, redactHeaders };
