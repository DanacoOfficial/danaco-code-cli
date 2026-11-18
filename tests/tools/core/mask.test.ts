// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy maskowania poświadczeń: klucze prywatne, nagłówki, tokeny dostawców, dane w adresach
// URL, hasła w poleceniach, pary nazwa=wartość oraz znaczniki z rodzajem w wyniku.

import { expect, test } from "bun:test";
import { MASK, mask, maskResult, maskValue } from "../../../src/tools/core/index.ts";
import type { MaskKind } from "../../../src/tools/core/index.ts";
import { plainRuntime } from "./helpers.ts";

/** Kontekst rdzenia z pustym środowiskiem dla wywołań bez ustawień. */
const RUNTIME = plainRuntime();

/** Pięć myślników ramki bloku klucza; składane w kodzie, by plik nie niósł pełnego nagłówka. */
const DASH = "-----";
/** Wiersz początku bloku klucza prywatnego. */
const BEGIN = DASH + "BEGIN OPENSSH PRIVATE KEY" + DASH;
/** Wiersz końca bloku klucza prywatnego. */
const END = DASH + "END OPENSSH PRIVATE KEY" + DASH;

test("mask replaces a private key block and a truncated block up to the end of the text", () => {
  expect(mask("przed\n" + BEGIN + "\nAAAAB3Nza\nC1rZXk=\n" + END + "\npo", RUNTIME)).toBe("przed\n" + MASK + "\npo");
  expect(mask("x\n" + DASH + "BEGIN RSA PRIVATE KEY" + DASH + "\nMIIEow", RUNTIME)).toBe("x\n" + MASK);
});

test("mask hides authorization headers, bearer tokens, known provider tokens and credential pairs", () => {
  expect(mask("Authorization: Bearer abc.def.ghi123456", RUNTIME)).toBe("Authorization: " + MASK);
  expect(mask("curl -H 'X: y' --oauth2-bearer Bearer sk_live_abcdefgh12", RUNTIME)).toBe("curl -H 'X: y' --oauth2-bearer Bearer " + MASK);
  expect(mask("GITHUB_TOKEN=abcdef1234567890", RUNTIME)).toBe("GITHUB_TOKEN=" + MASK);
  expect(mask('{"api_key": "abcdefghij12345"}', RUNTIME)).toBe('{"api_key": ' + MASK + "}");
  expect(mask("DB_PASSWORD: hunter2hunter2", RUNTIME)).toBe("DB_PASSWORD: " + MASK);
  for (const value of ["ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2", "AKIA" + "ABCDEFGHIJKLMNOP", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijk"])
    expect(mask("wartość " + value + " koniec", RUNTIME)).toBe("wartość " + MASK + " koniec");
});

test("mask hides URL user info, command line passwords, database passwords and key headers", () => {
  expect(mask("postgres://jan:tajnehaslo123@db.local/x", RUNTIME)).toBe("postgres://jan:" + MASK + "@db.local/x");
  expect(mask("tool --password 'super secret' --x", RUNTIME)).toBe("tool --password " + MASK + " --x");
  expect(mask("tool --api-key=abc123 x", RUNTIME)).toBe("tool --api-key=" + MASK + " x");
  expect(mask("mysql -u root -pTajne123 db", RUNTIME)).toBe("mysql -u root -p" + MASK + " db");
  expect(mask("sshpass -p haslo ssh host", RUNTIME)).toBe("sshpass -p " + MASK + " ssh host");
  expect(mask("X-Api-Key: abcdef123456", RUNTIME)).toBe("X-Api-Key: " + MASK);
});

test("mask leaves control variables, path variables, short values and prose unchanged", () => {
  for (const text of ["DANACO_TOOLS_CORE_BUDGET_TOKENS=0", "DANACO_TOOLS_FILES_PATHS_PROTECTED=/a/b:/c", "TOKEN_FILE=/etc/danaco/file", "author=Jan Kowalski", "Zwykły tekst o tokenach i hasłach.", "MAX_TOKENS=4000", "SECRETS_DIR_PATH=/x"])
    expect(mask(text, RUNTIME)).toBe(text);
  expect(mask("API_TOKEN=12345678", RUNTIME)).toBe("API_TOKEN=" + MASK);
  expect(mask("API_TOKEN=1234567", RUNTIME)).toBe("API_TOKEN=1234567");
  expect(mask("API_TOKEN=1234567", plainRuntime({ DANACO_TOOLS_CORE_MASK_MIN_VALUE: "4" }))).toBe("API_TOKEN=" + MASK);
  expect(mask("", RUNTIME)).toBe("");
});

test("maskResult uses typed markers, lists the kinds and applies the 16 character threshold and code expression rule", () => {
  expect(maskResult("", RUNTIME)).toEqual(["", []]);
  const [text, kinds] = maskResult("Authorization: Bearer abc.def.ghi123456\nAPI_TOKEN=abcdefghijklmnopq\nAPI_TOKEN=abcdefghijklmnop", RUNTIME);
  expect(text).toBe("Authorization: [MASKED: authorization header]\nAPI_TOKEN=[MASKED: credential value]\nAPI_TOKEN=abcdefghijklmnop");
  expect(kinds).toEqual(["authorization header", "credential value"]);
  expect(maskResult("token = os.environ.get(TOKEN)", RUNTIME)[0]).toBe("token = os.environ.get(TOKEN)");
  expect(maskResult("token = settings.secrets.github_token_value", RUNTIME)[0]).toBe("token = settings.secrets.github_token_value");
  expect(maskResult("token = ${GITHUB_TOKEN_VALUE_X}", RUNTIME)[0]).toBe("token = ${GITHUB_TOKEN_VALUE_X}");
  expect(maskResult('token = "settings.secrets.github_token"', RUNTIME)[0]).toBe("token = [MASKED: credential value]");
  expect(maskResult("hf_" + "a".repeat(30), RUNTIME)[1]).toEqual(["provider token"]);
});

test("maskValue walks strings, arrays and objects recursively and collects the kinds", () => {
  const found: MaskKind[] = [];
  const result = maskValue({ a: "Authorization: Bearer abc.def.ghi123456", b: ["GITHUB_TOKEN=abcdefghijklmnopqrs", 5], c: null }, found, RUNTIME);
  expect(result).toEqual({ a: "Authorization: [MASKED: authorization header]", b: ["GITHUB_TOKEN=[MASKED: credential value]", 5], c: null });
  expect(found).toEqual(["authorization header", "credential value"]);
});
