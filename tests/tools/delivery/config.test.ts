// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
/**
 * ============================================================================
 *  Danaco Code — testy konfiguracji dostarczania
 * ----------------------------------------------------------------------------
 *  Moduł:          delivery/config (testy)
 *  Odpowiedzialność:
 *                  Weryfikuje wyznaczanie parametrów dostarczania ze zmiennych
 *                  DANACO_*: wartości domyślne, rozwiązywanie ścieżek
 *                  względnych oraz zastępowanie wartości niepoprawnych.
 *  Zależności:     bun:test, delivery/config.
 *  Autor:          Danaco Official — Danaco Agent
 *  Wersja:         1.1.0
 *  Licencja:       własnościowa (© Danaco Holding Group Sp. z o.o.)
 * ============================================================================
 */

import { describe, expect, test } from "bun:test";
import { join, resolve } from "node:path";
import { DEFAULT_MAX_FILE_BYTES, DEFAULT_MAX_MESSAGE_CHARS, resolveDeliveryConfig } from "../../../src/tools/delivery/config.ts";

const CWD = resolve("workspace");
const SESSION = resolve("session");

describe("resolveDeliveryConfig", () => {
  test("stosuje wartości domyślne przy pustej konfiguracji", () => {
    const config = resolveDeliveryConfig({}, CWD, SESSION);
    expect(config.allowedDirectories).toEqual([CWD]);
    expect(config.maxFileBytes).toBe(DEFAULT_MAX_FILE_BYTES);
    expect(config.maxMessageChars).toBe(DEFAULT_MAX_MESSAGE_CHARS);
    expect(config.mode).toBe("local");
    expect(config.outboxDirectory).toBe(join(SESSION, "outbox"));
  });

  test("rozwiązuje wpisy względne względem katalogu roboczego", () => {
    const config = resolveDeliveryConfig({ DANACO_DELIVERY_DIRS: "out, " + resolve("abs") }, CWD, SESSION);
    expect(config.allowedDirectories).toEqual([join(CWD, "out"), resolve("abs")]);
  });

  test("odczytuje limity, tryb i katalog wyjściowy", () => {
    const config = resolveDeliveryConfig(
      { DANACO_DELIVERY_MAX_BYTES: "100", DANACO_DELIVERY_MAX_MESSAGE_CHARS: "50", DANACO_DELIVERY_MODE: "REMOTE", DANACO_DELIVERY_OUTBOX: "box" },
      CWD,
      SESSION,
    );
    expect(config.maxFileBytes).toBe(100);
    expect(config.maxMessageChars).toBe(50);
    expect(config.mode).toBe("remote");
    expect(config.outboxDirectory).toBe(join(CWD, "box"));
  });

  test("zastępuje wartości niepoprawne domyślnymi", () => {
    const config = resolveDeliveryConfig(
      { DANACO_DELIVERY_MAX_BYTES: "-5", DANACO_DELIVERY_MAX_MESSAGE_CHARS: "1.5", DANACO_DELIVERY_MODE: "inny", DANACO_DELIVERY_DIRS: " , " },
      CWD,
      SESSION,
    );
    expect(config.maxFileBytes).toBe(DEFAULT_MAX_FILE_BYTES);
    expect(config.maxMessageChars).toBe(DEFAULT_MAX_MESSAGE_CHARS);
    expect(config.mode).toBe("local");
    expect(config.allowedDirectories).toEqual([CWD]);
  });
});

/**
 * ============================================================================
 *  (c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.].
 *  Wszelkie prawa zastrzeżone. Oprogramowanie własnościowe i poufne.
 *  Wsparcie: support@danaco-group.pl
 *  Danaco Code 1.1.0 — koniec pliku.
 * ============================================================================
 */
