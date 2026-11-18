// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł typów poświadczeń. Odpowiada za kształt poświadczeń OAuth w magazynie, sprawdzenie zbliżającego
// się wygaśnięcia z marginesem oraz walidację struktury wczytanej z pliku.
// --- Poświadczenia OAuth i zawartość magazynu ---

interface OAuthCredentials {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
  scopes: string[];
}

interface StoredCredentials {
  danacoOauth?: OAuthCredentials;
}

// --- Wygaśnięcie z marginesem i walidacja struktury ---
function isExpiring(credentials: OAuthCredentials, now: number, marginMs: number): boolean {
  return credentials.expiresAt - marginMs <= now;
}

function isStoredCredentials(value: unknown): value is StoredCredentials {
  if (!value || typeof value !== "object") return false;
  const record = value as { danacoOauth?: unknown };
  if (record.danacoOauth === undefined) return true;
  const oauth = record.danacoOauth as Partial<OAuthCredentials> | null;
  return (
    !!oauth &&
    typeof oauth.accessToken === "string" &&
    (oauth.refreshToken === null || typeof oauth.refreshToken === "string") &&
    typeof oauth.expiresAt === "number" &&
    Array.isArray(oauth.scopes)
  );
}

export type { OAuthCredentials, StoredCredentials };
export { isExpiring, isStoredCredentials };
