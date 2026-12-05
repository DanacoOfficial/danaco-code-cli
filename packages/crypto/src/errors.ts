// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/crypto/src/errors.ts
// Responsibility:   Moduł definiuje hierarchię typów błędów warstwy kryptografii. Każdy typ błędu niesie stabilny kod maszynowy, co pozwala warstwom wyższym rozpoznawać przyczynę niepowodzenia niezależnie od treści komunikatu.
// Dependencies:     wbudowany typ Error środowiska uruchomieniowego.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Bazowy typ błędu warstwy kryptografii, wspólny dla wszystkich niepowodzeń sektora.
 * Instancja przenosi stabilny kod maszynowy identyfikujący klasę błędu.
 */
class CryptoError extends Error {
  /** Stabilny kod maszynowy klasy błędu, przeznaczony do rozpoznawania programowego. */
  readonly code: string;
  /**
   * Tworzy błąd warstwy kryptografii.
   *
   * @param code Stabilny kod maszynowy klasy błędu.
   * @param message Czytelny opis przyczyny niepowodzenia.
   * @param options Opcjonalne pole cause przenoszące błąd źródłowy.
   */
  constructor(code: string, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "CryptoError";
    this.code = code;
  }
}

/**
 * Błąd sygnalizujący, że klucz użyty do weryfikacji nie należy do magazynu zaufania.
 * Niesie identyfikator klucza, którego zaufanie nie zostało potwierdzone.
 */
class UntrustedKeyError extends CryptoError {
  /** Identyfikator klucza, który nie został uznany za zaufany. */
  readonly keyId: string;
  /**
   * Tworzy błąd braku zaufania do klucza.
   *
   * @param keyId Identyfikator klucza, którego zaufanie nie zostało potwierdzone.
   * @param message Czytelny opis przyczyny niepowodzenia.
   * @param options Opcjonalne pole cause przenoszące błąd źródłowy.
   */
  constructor(keyId: string, message: string, options?: { cause?: unknown }) {
    super("ERR_CRYPTO_UNTRUSTED_KEY", message, options);
    this.name = "UntrustedKeyError";
    this.keyId = keyId;
  }
}

/**
 * Błąd sygnalizujący, że podpis nie przeszedł weryfikacji kryptograficznej.
 */
class SignatureInvalidError extends CryptoError {
  /**
   * Tworzy błąd nieprawidłowego podpisu.
   *
   * @param message Czytelny opis przyczyny niepowodzenia.
   * @param options Opcjonalne pole cause przenoszące błąd źródłowy.
   */
  constructor(message: string, options?: { cause?: unknown }) {
    super("ERR_CRYPTO_SIGNATURE_INVALID", message, options);
    this.name = "SignatureInvalidError";
  }
}

/**
 * Błąd sygnalizujący, że wybrany backend składu poświadczeń jest niedostępny.
 * Niesie nazwę backendu, którego nie udało się użyć.
 */
class KeychainUnavailableError extends CryptoError {
  /** Nazwa backendu składu poświadczeń, który okazał się niedostępny. */
  readonly backend: string;
  /**
   * Tworzy błąd niedostępności składu poświadczeń.
   *
   * @param backend Nazwa backendu, którego nie udało się użyć.
   * @param message Czytelny opis przyczyny niepowodzenia.
   * @param options Opcjonalne pole cause przenoszące błąd źródłowy.
   */
  constructor(backend: string, message: string, options?: { cause?: unknown }) {
    super("ERR_CRYPTO_KEYCHAIN_UNAVAILABLE", message, options);
    this.name = "KeychainUnavailableError";
    this.backend = backend;
  }
}

/**
 * Rozstrzyga, czy podana wartość jest instancją błędu warstwy kryptografii.
 *
 * @param value Dowolna wartość do sprawdzenia.
 * @returns Wartość logiczna zawężająca typ do CryptoError, prawda dla instancji
 *   bazowego typu błędu sektora oraz jego podtypów.
 */
function isCryptoError(value: unknown): value is CryptoError {
  return value instanceof CryptoError;
}

export { CryptoError, UntrustedKeyError, SignatureInvalidError, KeychainUnavailableError, isCryptoError };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
