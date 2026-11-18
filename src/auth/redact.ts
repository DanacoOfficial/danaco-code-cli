// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Maskowanie sekretów; token nigdy nie trafia do dziennika.

const TOKEN_FAMILY = "sk-" + "ant-";

const SECRET_HEADERS: ReadonlySet<string> = new Set(["authorization", "x-api-key", "proxy-authorization", "cookie", "set-cookie"]);

const BEARER = /\b(Bearer)\s+([A-Za-z0-9._~+\/=-]{8,})/g;

const FAMILY = new RegExp(TOKEN_FAMILY + "[A-Za-z0-9._~+\\/=-]{8,}", "g");

/** Maska zawiera długość sekretu, ale żaden jego znak. */
function mask(secret: string): string {
  return `[redacted:${secret.length}]`;
}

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
