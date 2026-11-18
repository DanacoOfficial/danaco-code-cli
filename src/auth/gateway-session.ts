// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { StaticTokenProvider } from "./token-provider.ts";
import type { TokenProvider } from "./token-provider.ts";

function isSessionCredential(credential: string, prefix: string | undefined): boolean {
  if (credential.length === 0) return false;
  return prefix === undefined || prefix === "" || credential.startsWith(prefix);
}

function sessionCredentialProvider(credential: string | undefined, prefix: string | undefined): TokenProvider | null {
  if (!credential || !isSessionCredential(credential, prefix)) return null;
  return new StaticTokenProvider(credential, "gateway-session");
}

export { isSessionCredential, sessionCredentialProvider };
