// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: telemetry/log (sektor telemetrii Danaco Code).
// Odpowiedzialność: moduł definiuje rekord dziennika w konwencji OpenTelemetry, obejmujący znacznik
//   czasu, wagę, treść, atrybuty oraz opcjonalne identyfikatory śladu i spanu, a także procedurę
//   budowy rekordu i mechanizm maskowania. Maskowanie zastępuje wartości atrybutów o nazwach
//   uznanych za sekretne oraz wartości wrażliwe rozpoznane w treści tekstowej, takie jak nagłówki
//   okaziciela, klucze, tokeny i dane uwierzytelniające w adresach, co zapobiega ujawnieniu
//   poświadczeń w wyeksportowanych dziennikach.
// Zależności: brak zależności zewnętrznych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/** Dopuszczalny typ wartości atrybutu dziennika: napis, liczba albo wartość logiczna. */
type AttributeValue = string | number | boolean;

/** Niemodyfikowalna mapa atrybutów dziennika odwzorowująca nazwę atrybutu na jego wartość. */
type Attributes = Readonly<Record<string, AttributeValue>>;

/** Waga rekordu dziennika uporządkowana rosnąco od diagnostyki po błąd. */
type Severity = "debug" | "info" | "warn" | "error";

/** Odwzorowanie wagi na numer wagi w konwencji OpenTelemetry. */
const SEVERITY_NUMBER: Readonly<Record<Severity, number>> = { debug: 5, info: 9, warn: 13, error: 17 };

/** Odwzorowanie wagi na jej reprezentację tekstową w konwencji OpenTelemetry. */
const SEVERITY_TEXT: Readonly<Record<Severity, string>> = { debug: "DEBUG", info: "INFO", warn: "WARN", error: "ERROR" };

/**
 * Gotowy rekord dziennika. Pola opisują znacznik czasu w milisekundach ery uniksowej, wagę wraz z
 * jej numerem, treść, atrybuty oraz opcjonalne identyfikatory śladu i spanu wiążące wpis z trace.
 */
interface LogRecord {
  readonly timeUnixMs: number;
  readonly severity: Severity;
  readonly severityNumber: number;
  readonly body: string;
  readonly attributes: Attributes;
  readonly traceId?: string;
  readonly spanId?: string;
}

/**
 * Dane wejściowe procedury budowy rekordu dziennika.
 *
 * Pola `severity` i `body` są wymagane. Pole `timeUnixMs` pozwala narzucić znacznik czasu, a `now`
 * wstrzyknąć źródło czasu wykorzystywane przy jego braku. Pola `traceId` i `spanId` wiążą wpis z
 * trace. Pole `attributes` dostarcza atrybuty, a `maskSecrets` włącza ich maskowanie.
 */
interface LogRecordInput {
  readonly severity: Severity;
  readonly body: string;
  readonly timeUnixMs?: number;
  readonly attributes?: Attributes;
  readonly traceId?: string;
  readonly spanId?: string;
  readonly maskSecrets?: boolean;
  readonly now?: () => number;
}

/** Wartość zastępcza wstawiana w miejsce zamaskowanej wartości atrybutu sekretnego. */
const MASK = "***";

/** Zbiór nazw atrybutów bezwarunkowo uznawanych za sekretne. */
const SECRET_KEYS: ReadonlySet<string> = new Set([
  "authorization",
  "api-key",
  "x-api-key",
  "apikey",
  "api_key",
  "cookie",
  "set-cookie",
  "password",
  "secret",
  "token",
  "access_token",
  "refresh_token",
]);

/**
 * Rozstrzyga, czy nazwa atrybutu wskazuje wartość sekretną. Oprócz nazw ze zbioru dokładnych
 * dopasowań rozpoznawane są nazwy zawierające wyrazy wskazujące na poświadczenie.
 *
 * @param key Nazwa atrybutu podlegająca ocenie.
 * @returns Wartość prawdziwa, gdy nazwa wskazuje wartość sekretną.
 */
function isSecretKey(key: string): boolean {
  const k = key.toLowerCase();
  if (SECRET_KEYS.has(k)) return true;
  return k.includes("password") || k.includes("secret") || k.includes("apikey") || k.includes("api_key") || k.endsWith("token");
}

/**
 * Wzorce wartości wrażliwych rozpoznawanych w treści tekstowej, każdy z funkcją zastępującą.
 * Obejmują nagłówki okaziciela, klucze o znanych przedrostkach, tokeny JWT, dane uwierzytelniające
 * zapisane w adresie oraz przypisania wartości do nazw poświadczeń.
 */
const SECRET_VALUE_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(authorization["']?\s*[:=]\s*["']?)(?:(?:Bearer|Basic)\s+)?[^\s"',;&]+/gi, "$1***"],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi, "Bearer ***"],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*/g, "***"],
  [/\bsk-[A-Za-z0-9_-]{8,}/g, "***"],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, "***"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "***"],
  [/(\b[a-z][a-z0-9+.-]*:\/\/)[^/\s:@]+(?::[^@\s/]*)?@/gi, "$1***@"],
  [/\b((?:api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password|passwd)["']?\s*[:=]\s*["']?)[^\s"',;&]+/gi, "$1***"],
];

/**
 * Maskuje wartości wrażliwe w treści tekstowej. Rozpoznawane są nagłówki okaziciela, klucze o
 * znanych przedrostkach, tokeny JWT, dane uwierzytelniające w adresach oraz przypisania wartości do
 * nazw poświadczeń; pozostała treść pozostaje bez zmian.
 *
 * @param text Treść podlegająca maskowaniu.
 * @returns Treść z zastąpionymi wartościami wrażliwymi; ten sam napis, gdy nic nie zamaskowano.
 */
function maskText(text: string): string {
  let out = text;
  for (const [pattern, replacement] of SECRET_VALUE_PATTERNS) out = out.replace(pattern, replacement);
  return out;
}

/**
 * Zwraca atrybuty z zamaskowanymi wartościami kluczy sekretnych oraz z zamaskowanymi wartościami
 * wrażliwymi w wartościach tekstowych. Gdy maskowanie jest wyłączone albo żadnej wartości nie
 * zamaskowano, zwracana jest oryginalna mapa, co pozwala uniknąć zbędnej kopii.
 *
 * @param attributes Atrybuty wejściowe podlegające maskowaniu.
 * @param enabled Wartość prawdziwa włączająca maskowanie.
 * @returns Atrybuty po maskowaniu albo oryginalna mapa, gdy nie zaszła zmiana.
 */
function maskAttributes(attributes: Attributes, enabled: boolean): Attributes {
  if (!enabled) return attributes;
  let changed = false;
  const out: Record<string, AttributeValue> = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (isSecretKey(key)) {
      out[key] = MASK;
      changed = true;
    } else if (typeof value === "string") {
      const masked = maskText(value);
      if (masked !== value) changed = true;
      out[key] = masked;
    } else out[key] = value;
  }
  return changed ? out : attributes;
}

/**
 * Buduje rekord dziennika na podstawie danych wejściowych, uzupełniając znacznik czasu i numer
 * wagi oraz nakładając maskowanie atrybutów, które jest domyślnie włączone.
 *
 * @param input Dane wejściowe rekordu dziennika.
 * @returns Gotowy, niemodyfikowalny rekord dziennika.
 */
function makeLogRecord(input: LogRecordInput): LogRecord {
  const now = input.now ?? Date.now;
  const mask = input.maskSecrets ?? true;
  const attributes = maskAttributes(input.attributes ?? {}, mask);
  const base = {
    timeUnixMs: input.timeUnixMs ?? now(),
    severity: input.severity,
    severityNumber: SEVERITY_NUMBER[input.severity],
    body: mask ? maskText(input.body) : input.body,
    attributes,
  };
  return {
    ...base,
    ...(input.traceId !== undefined ? { traceId: input.traceId } : {}),
    ...(input.spanId !== undefined ? { spanId: input.spanId } : {}),
  };
}

export { makeLogRecord, maskAttributes, maskText, isSecretKey, SEVERITY_NUMBER, SEVERITY_TEXT, MASK, SECRET_KEYS };
export type { AttributeValue, Attributes, Severity, LogRecord, LogRecordInput };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
