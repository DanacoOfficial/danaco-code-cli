// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: pkce (sektor auth Danaco Code).
// Odpowiedzialność: moduł realizuje mechanizm Proof Key for Code Exchange zgodny z dokumentem
//   RFC 7636: wytwarza weryfikator kodu, wyznacza wyzwanie metodą skrótu SHA-256, generuje wartość stanu
//   zabezpieczającą przed fałszerstwem żądania oraz buduje adres autoryzacji przepływu OAuth.
// Zależności: brak zależności zewnętrznych; moduł korzysta z wbudowanych interfejsów kryptografii
//   oraz kodowania środowiska uruchomieniowego.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/**
 * Koduje ciąg bajtów w wariancie base64url bez znaków dopełnienia.
 *
 * @param bytes Ciąg bajtów do zakodowania.
 * @returns Reprezentacja base64url przekazanych bajtów.
 */
function base64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Generuje weryfikator kodu przepływu PKCE na podstawie losowych bajtów.
 *
 * @param random Źródło losowych bajtów; domyślnie generator kryptograficznie bezpieczny.
 * @returns Weryfikator kodu zakodowany w wariancie base64url.
 */
function generateVerifier(random: (length: number) => Uint8Array = (length) => crypto.getRandomValues(new Uint8Array(length))): string {
  return base64Url(random(32));
}

/**
 * Wyznacza wyzwanie kodu metodą skrótu SHA-256 zgodnie z RFC 7636 dla podanego weryfikatora.
 *
 * @param verifier Weryfikator kodu przepływu PKCE.
 * @returns Wyzwanie kodu, czyli skrót SHA-256 weryfikatora zakodowany w wariancie base64url.
 */
async function challengeFor(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64Url(new Uint8Array(digest));
}

/**
 * Generuje wartość stanu przepływu autoryzacji na podstawie losowych bajtów.
 *
 * @param random Źródło losowych bajtów; domyślnie generator kryptograficznie bezpieczny.
 * @returns Wartość stanu zakodowana w wariancie base64url.
 */
function generateState(random: (length: number) => Uint8Array = (length) => crypto.getRandomValues(new Uint8Array(length))): string {
  return base64Url(random(32));
}

/**
 * Zestaw parametrów wejściowych wymaganych do zbudowania adresu autoryzacji przepływu OAuth,
 * obejmujący adres bazowy, identyfikator klienta, listę zakresów, wyzwanie kodu, wartość stanu,
 * sposób przekierowania oraz opcjonalne parametry organizacji i podpowiedzi logowania.
 */
interface AuthorizeUrlInput {
  authorizeUrl: string;
  clientId: string;
  scopes: readonly string[];
  codeChallenge: string;
  state: string;
  redirect: { kind: "manual"; url: string } | { kind: "local"; port: number };
  orgUuid?: string;
  loginHint?: string;
  loginMethod?: string;
}

/**
 * Buduje adres autoryzacji przepływu OAuth na podstawie przekazanych parametrów.
 *
 * Parametry adresu są dołączane w ustalonej kolejności wymaganej przez serwer autoryzacji.
 *
 * @param input Zestaw parametrów autoryzacji opisany typem `AuthorizeUrlInput`.
 * @returns Pełny adres autoryzacji w postaci napisu.
 */
function buildAuthorizeUrl(input: AuthorizeUrlInput): string {
  const url = new URL(input.authorizeUrl);
  url.searchParams.append("code", "true");
  url.searchParams.append("client_id", input.clientId);
  url.searchParams.append("response_type", "code");
  url.searchParams.append("redirect_uri", input.redirect.kind === "manual" ? input.redirect.url : `http://localhost:${input.redirect.port}/callback`);
  url.searchParams.append("scope", input.scopes.join(" "));
  url.searchParams.append("code_challenge", input.codeChallenge);
  url.searchParams.append("code_challenge_method", "S256");
  url.searchParams.append("state", input.state);
  if (input.orgUuid) url.searchParams.append("orgUUID", input.orgUuid);
  if (input.loginHint) url.searchParams.append("login_hint", input.loginHint);
  if (input.loginMethod) url.searchParams.append("login_method", input.loginMethod);
  return url.toString();
}

export type { AuthorizeUrlInput };
export { base64Url, generateVerifier, challengeFor, generateState, buildAuthorizeUrl };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
