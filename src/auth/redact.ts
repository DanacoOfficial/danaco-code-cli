// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: redact (sektor auth Danaco Code).
// Odpowiedzialność: moduł maskuje wartości sekretów w tekstach i nagłówkach przeznaczonych do
//   zapisu diagnostycznego, tak aby żaden token dostępu ani klucz uwierzytelnienia nie został
//   utrwalony w postaci jawnej; w miejsce sekretu pozostawia wyłącznie informację o jego długości.
// Zależności: brak zależności zewnętrznych; moduł korzysta z wbudowanych mechanizmów wyrażeń
//   regularnych środowiska uruchomieniowego.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/** Rozpoznawany przedrostek rodziny tokenów uwierzytelnienia używany w dopasowaniu sekretów. */
const TOKEN_FAMILY = "sk-" + "ant-";

const SECRET_HEADERS: ReadonlySet<string> = new Set(["authorization", "x-api-key", "proxy-authorization", "cookie", "set-cookie"]);

const BEARER = /\b(Bearer)\s+([A-Za-z0-9._~+\/=-]{8,})/g;

const FAMILY = new RegExp(TOKEN_FAMILY + "[A-Za-z0-9._~+\\/=-]{8,}", "g");

/**
 * Zwraca maskę zastępującą wartość sekretu.
 *
 * @param secret Wartość sekretu do zamaskowania.
 * @returns Napis zawierający wyłącznie długość sekretu, bez żadnego z jego znaków.
 */
function mask(secret: string): string {
  return `[redacted:${secret.length}]`;
}

/**
 * Maskuje w tekście wartości tokenów rozpoznane po schemacie Bearer oraz po przedrostku rodziny
 * tokenów uwierzytelnienia.
 *
 * @param text Tekst mogący zawierać wartości sekretów.
 * @returns Tekst, w którym rozpoznane sekrety zostały zastąpione maską.
 */
function redactSecrets(text: string): string {
  return text.replace(BEARER, (_match, scheme: string, token: string) => `${scheme} ${mask(token)}`).replace(FAMILY, (token) => mask(token));
}

/**
 * Maskuje wartości nagłówków przenoszących poświadczenia, a w pozostałych nagłówkach maskuje
 * ewentualne sekrety wykryte w ich wartościach.
 *
 * @param headers Mapa nazw nagłówków na ich wartości.
 * @returns Nowa mapa nagłówków, w której wartości nagłówków poufnych oraz nagłówków poświadczeń
 *   zostały zastąpione maską, a wartości pozostałych nagłówków poddane maskowaniu sekretów.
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
