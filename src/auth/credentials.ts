// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
interface OAuthCredentials {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
  scopes: string[];
}

interface StoredCredentials {
  danacoOauth?: OAuthCredentials;
}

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
