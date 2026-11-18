// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł redakcji sekretów. Odpowiada za maskowanie tokenów Bearer, ciągów rodziny tokenów dostawcy
// i nagłówków sekretnych w tekście logów i widoków — token nigdy nie trafia do logu.

// --- Wzorce sekretów i maska ---
const TOKEN_FAMILY = "sk-" + "ant-";
const SECRET_HEADERS: ReadonlySet<string> = new Set(["authorization", "x-api-key", "proxy-authorization", "cookie", "set-cookie"]);
const BEARER = /\b(Bearer)\s+([A-Za-z0-9._~+\/=-]{8,})/g;
const FAMILY = new RegExp(TOKEN_FAMILY + "[A-Za-z0-9._~+\\/=-]{8,}", "g");

function mask(secret: string): string {
  return `[redacted:${secret.length}]`;
}

// --- Redakcja tekstu i nagłówków ---
function redactSecrets(text: string): string {
  return text.replace(BEARER, (_match, scheme: string, token: string) => `${scheme} ${mask(token)}`).replace(FAMILY, (token) => mask(token));
}

function redactHeaders(headers: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    result[name] = SECRET_HEADERS.has(lower) || lower.startsWith("x-danaco-credential") ? mask(value) : redactSecrets(value);
  }
  return result;
}

export { TOKEN_FAMILY, mask, redactSecrets, redactHeaders };
