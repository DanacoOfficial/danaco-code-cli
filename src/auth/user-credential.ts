// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: user-credential (sektor auth Danaco Code).
// Odpowiedzialność: moduł definiuje poświadczenie, którym Code CLI uwierzytelnia się wobec bramy
//   zdalnej: klucz dostępu konta Danaco. Klucz identyfikuje konto (UID), nie ma daty ważności i nie
//   wymaga logowania interaktywnego ani odświeżania. Poświadczenie jest odrębnym typem względem
//   poświadczeń dostawcy modelu. Moduł wybiera źródło klucza w ustalonej kolejności: zmienna
//   DANACO_ACCESS_KEY (z aliasem DANACO_USER_TOKEN), plik wskazany zmienną DANACO_ACCESS_KEY_FILE
//   oraz magazyn kluczy z publicznego API modułu store; udostępnia także zapis klucza do magazynu.
// Zależności: odczyt pliku i katalog domowy ze standardowej biblioteki środowiska uruchomieniowego,
//   zestaw kluczy konfiguracji sektora SDK, typ błędu domeny oraz magazyn poświadczeń sektora auth.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { EnvSource } from "../config/index.ts";
import type { SectorKeys } from "../sdk/keys.ts";
import { DanacoError } from "../shared/index.ts";
import { createCredentialStore } from "./store.ts";
import type { CredentialStore } from "./store.ts";

/** Źródło klucza dostępu: zmienna, plik albo magazyn kluczy. */
type UserCredentialSource = "access-key-env" | "access-key-file" | "access-key-store";

/** Najdłuższy dopuszczalny klucz dostępu w znakach. */
const MAX_ACCESS_KEY_LENGTH = 512;

/** Nazwa pliku magazynu klucza dostępu w katalogu konfiguracji konta. */
const ACCESS_KEY_STORE_FILE = "access-key.json";

/**
 * Poświadczenie konta Danaco wobec bramy. Pole `kind` ma stałą wartość `danaco-user`, co odróżnia je
 * od poświadczeń dostawcy. Klucz nie wygasa i nie jest odświeżany, więc pole `usesTokenCache` jest
 * zawsze fałszywe, a metoda `invalidate` nie ma skutku: odpowiedź 401 oznacza klucz nieznany albo
 * unieważniony i nie jest ponawiana. Klucz jest wysyłany do bramy wyłącznie w nagłówku Authorization
 * typu Bearer.
 */
interface DanacoUserCredential {
  readonly kind: "danaco-user";
  readonly source: UserCredentialSource;
  readonly usesTokenCache: boolean;
  getToken(): Promise<string>;
  invalidate(): void;
}

/**
 * Zależności wyboru źródła: pole `home` dostarcza katalog domowy konta, pole `env` źródło zmiennych
 * środowiskowych dla magazynu kluczy, a pole `readFile` odczyt pliku z kluczem.
 */
interface UserCredentialDeps {
  home?: () => string;
  env?: EnvSource;
  readFile?: (path: string) => string;
}

/**
 * Sprawdza poprawność klucza dostępu: niepusty, jednowierszowy, bez białych znaków, ze znaków
 * drukowalnych ASCII i nie dłuższy niż limit. Komunikat błędu nigdy nie zawiera klucza.
 *
 * @param key Klucz do sprawdzenia.
 * @returns Klucz bez zmian.
 * @throws DanacoError o kodzie ACCESS_KEY_INVALID, gdy klucz nie spełnia warunków.
 */
function validateAccessKey(key: string): string {
  if (key === "" || key.length > MAX_ACCESS_KEY_LENGTH || !/^[\x21-\x7e]+$/.test(key))
    throw new DanacoError("ACCESS_KEY_INVALID", `The access key is invalid: it must be a single token of 1 to ${MAX_ACCESS_KEY_LENGTH} printable ASCII characters without spaces.`);
  return key;
}

/** Tworzy poświadczenie ze stałego klucza dostępu. */
function credentialFromKey(key: string, source: UserCredentialSource): DanacoUserCredential {
  return { kind: "danaco-user", source, usesTokenCache: false, getToken: async () => key, invalidate() {} };
}

/** Wyznacza ścieżkę pliku magazynu klucza dostępu: katalog konfiguracji konta albo katalog w katalogu domowym. */
function accessKeyStorePath(keys: Pick<SectorKeys, "accountConfigDir">, home: string): string {
  return join(keys.accountConfigDir ?? join(home, ".danaco"), ACCESS_KEY_STORE_FILE);
}

/** Otwiera magazyn klucza dostępu przez publiczne API modułu store (skład systemowy albo plik 0600). */
function openAccessKeyStore(keys: Pick<SectorKeys, "accountConfigDir">, deps: UserCredentialDeps): CredentialStore {
  const path = accessKeyStorePath(keys, (deps.home ?? homedir)());
  return createCredentialStore(path, deps.env !== undefined ? { env: deps.env } : {});
}

/**
 * Odczytuje klucz z pliku wskazanego zmienną DANACO_ACCESS_KEY_FILE. Błąd odczytu i pusty plik kończą
 * się jawnym błędem z nazwą zmiennej, bez treści klucza.
 */
function readAccessKeyFile(path: string, deps: UserCredentialDeps): string {
  let text: string;
  try {
    text = (deps.readFile ?? ((file) => readFileSync(file, "utf8")))(path);
  } catch {
    throw new DanacoError("ACCESS_KEY_FILE_UNREADABLE", `The file named by DANACO_ACCESS_KEY_FILE cannot be read: ${path}`);
  }
  const key = text.trim();
  if (key === "") throw new DanacoError("ACCESS_KEY_FILE_EMPTY", `The file named by DANACO_ACCESS_KEY_FILE holds no access key: ${path}`);
  return validateAccessKey(key);
}

/**
 * Wybiera klucz dostępu konta Danaco w kolejności: zmienna DANACO_ACCESS_KEY (alias dawnej nazwy
 * DANACO_USER_TOKEN, gdy pierwsza jest nieustawiona), plik z DANACO_ACCESS_KEY_FILE, magazyn kluczy.
 * Poświadczeń dostawcy modelu ta procedura nie rozpatruje.
 *
 * @param keys Zestaw kluczy konfiguracji sektora.
 * @param deps Zależności wyboru źródła.
 * @returns Poświadczenie konta albo wartość null, gdy żadne źródło nie zawiera klucza.
 * @throws DanacoError o kodzie ACCESS_KEY_INVALID, ACCESS_KEY_FILE_UNREADABLE albo
 *   ACCESS_KEY_FILE_EMPTY, gdy wskazane źródło zawiera niepoprawny klucz albo jest nieczytelne.
 */
async function resolveUserCredential(keys: SectorKeys, deps: UserCredentialDeps = {}): Promise<DanacoUserCredential | null> {
  const fromEnv = keys.accessKey ?? keys.userToken;
  if (fromEnv) return credentialFromKey(validateAccessKey(fromEnv), "access-key-env");
  if (keys.accessKeyFile) return credentialFromKey(readAccessKeyFile(keys.accessKeyFile, deps), "access-key-file");
  const stored = (await openAccessKeyStore(keys, deps).read())?.danacoAccessKey;
  return stored ? credentialFromKey(stored, "access-key-store") : null;
}

/**
 * Zapisuje klucz dostępu w magazynie kluczy; zapis zastępuje poprzedni klucz konta.
 *
 * @param key Klucz dostępu do zapisania.
 * @param keys Zestaw kluczy konfiguracji sektora.
 * @param deps Zależności magazynu.
 * @returns Opis miejsca zapisu (ścieżka albo nazwa składu), bez klucza.
 * @throws DanacoError o kodzie ACCESS_KEY_INVALID, gdy klucz jest niepoprawny.
 */
async function storeAccessKey(key: string, keys: Pick<SectorKeys, "accountConfigDir">, deps: UserCredentialDeps = {}): Promise<string> {
  const store = openAccessKeyStore(keys, deps);
  await store.write({ danacoAccessKey: validateAccessKey(key) });
  return store.path;
}

export type { DanacoUserCredential, UserCredentialDeps, UserCredentialSource };
export {
  resolveUserCredential,
  credentialFromKey,
  validateAccessKey,
  storeAccessKey,
  accessKeyStorePath,
  openAccessKeyStore,
  MAX_ACCESS_KEY_LENGTH,
};

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
