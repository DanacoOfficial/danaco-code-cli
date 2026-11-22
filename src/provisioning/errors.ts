// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: provisioning/errors.
// Odpowiedzialność: definiuje jednolitą taksonomię błędów obligatoryjnego kroku provisioningu
//   komponentów, aby każda warstwa sektora zgłaszała awarię w stałym kształcie z kodem maszynowym.
// Zależności: brak zależności zewnętrznych.
// Autor: Danaco Official — Danaco Agent.
// Licencja: licencja własnościowa Danaco.

/**
 * Bazowy błąd sektora provisioningu. Każdy błąd niesie stabilny kod maszynowy w polu `code`,
 * dzięki czemu warstwa wywołująca rozpoznaje rodzaj awarii bez analizy treści komunikatu.
 */
class ProvisioningError extends Error {
  readonly code: string;
  /**
   * @param code Stabilny identyfikator rodzaju błędu w formacie `ERR_PROVISIONING_*`.
   * @param message Pełny komunikat opisujący przyczynę w rejestrze formalnym.
   * @param options Opcjonalna przyczyna źródłowa zachowywana w polu `cause`.
   */
  constructor(code: string, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ProvisioningError";
    this.code = code;
  }
}

/**
 * Błąd nieprawidłowego lub niedostępnego manifestu wymaganych komponentów.
 */
class ManifestError extends ProvisioningError {
  /**
   * @param message Pełny komunikat wskazujący naruszoną regułę manifestu.
   * @param options Opcjonalna przyczyna źródłowa.
   */
  constructor(message: string, options?: { cause?: unknown }) {
    super("ERR_PROVISIONING_MANIFEST", message, options);
    this.name = "ManifestError";
  }
}

/**
 * Błąd pobrania artefaktu komponentu z konfigurowalnego źródła HTTPS po wyczerpaniu prób.
 */
class DownloadError extends ProvisioningError {
  readonly url: string;
  readonly attempts: number;
  /**
   * @param url Adres źródłowy, którego dotyczyło pobranie.
   * @param attempts Liczba wykonanych prób pobrania.
   * @param message Pełny komunikat opisujący przyczynę niepowodzenia.
   * @param options Opcjonalna przyczyna źródłowa.
   */
  constructor(url: string, attempts: number, message: string, options?: { cause?: unknown }) {
    super("ERR_PROVISIONING_DOWNLOAD", message, options);
    this.name = "DownloadError";
    this.url = url;
    this.attempts = attempts;
  }
}

/**
 * Błąd niezgodności sumy kontrolnej pobranego artefaktu z wartością z manifestu.
 */
class ChecksumMismatchError extends ProvisioningError {
  readonly componentId: string;
  readonly expected: string;
  readonly actual: string;
  /**
   * @param componentId Identyfikator komponentu, którego dotyczy niezgodność.
   * @param expected Oczekiwana suma kontrolna w zapisie szesnastkowym.
   * @param actual Obliczona suma kontrolna w zapisie szesnastkowym.
   */
  constructor(componentId: string, expected: string, actual: string) {
    super("ERR_PROVISIONING_CHECKSUM", `suma kontrolna komponentu ${componentId} jest niezgodna z manifestem`);
    this.name = "ChecksumMismatchError";
    this.componentId = componentId;
    this.expected = expected;
    this.actual = actual;
  }
}

/**
 * Błąd niezgodności rozmiaru pobranego artefaktu z wartością deklarowaną w manifescie.
 */
class SizeMismatchError extends ProvisioningError {
  readonly componentId: string;
  readonly expected: number;
  readonly actual: number;
  /**
   * @param componentId Identyfikator komponentu, którego dotyczy niezgodność.
   * @param expected Oczekiwany rozmiar artefaktu w bajtach.
   * @param actual Rzeczywisty rozmiar pobranego artefaktu w bajtach.
   */
  constructor(componentId: string, expected: number, actual: number) {
    super("ERR_PROVISIONING_SIZE", `rozmiar komponentu ${componentId} jest niezgodny z manifestem`);
    this.name = "SizeMismatchError";
    this.componentId = componentId;
    this.expected = expected;
    this.actual = actual;
  }
}

/**
 * Błąd odrzucenia podpisu komponentu przez obowiązującą politykę weryfikacji.
 */
class SignatureRejectedError extends ProvisioningError {
  readonly componentId: string;
  readonly reason: string;
  /**
   * @param componentId Identyfikator komponentu, którego podpis odrzucono.
   * @param reason Pełny opis przyczyny odrzucenia zgłoszony przez weryfikator.
   */
  constructor(componentId: string, reason: string) {
    super("ERR_PROVISIONING_SIGNATURE", `podpis komponentu ${componentId} został odrzucony: ${reason}`);
    this.name = "SignatureRejectedError";
    this.componentId = componentId;
    this.reason = reason;
  }
}

/**
 * Błąd użycia źródła bez szyfrowania transportu, gdy polityka wymaga połączenia HTTPS.
 */
class InsecureSourceError extends ProvisioningError {
  readonly url: string;
  /**
   * @param url Adres źródłowy, którego schemat nie spełnia wymogu HTTPS.
   */
  constructor(url: string) {
    super("ERR_PROVISIONING_INSECURE_SOURCE", `źródło komponentów musi używać protokołu HTTPS: ${url}`);
    this.name = "InsecureSourceError";
    this.url = url;
  }
}

/**
 * Zawęża wartość nieznaną do błędu sektora provisioningu na podstawie łańcucha prototypów.
 *
 * @param value Wartość poddawana sprawdzeniu.
 * @returns Prawda, gdy wartość jest egzemplarzem {@link ProvisioningError}.
 */
function isProvisioningError(value: unknown): value is ProvisioningError {
  return value instanceof ProvisioningError;
}

export {
  ProvisioningError,
  ManifestError,
  DownloadError,
  ChecksumMismatchError,
  SizeMismatchError,
  SignatureRejectedError,
  InsecureSourceError,
  isProvisioningError,
};

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
