// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: store (sektor auth Danaco Code).
// Odpowiedzialność: moduł udostępnia magazyn poświadczeń OAuth. Wariant plikowy przechowuje
//   poświadczenia w pliku z prawami 0600, stosuje zapis atomowy przez plik tymczasowy oraz
//   wykrywa zmiany wprowadzone przez inny proces. Wariant składu poświadczeń systemu
//   przechowuje poświadczenia w składzie systemowym wybranym przez warstwę kryptografii; gdy
//   skład jest niedostępny, przechodzi jawnie i z powiadomieniem na plik zaszyfrowany, a
//   poświadczenia z dotychczasowego pliku jawnego migruje do nowego miejsca. Wariant pamięciowy
//   dostarcza równoważną implementację na potrzeby testów jednostkowych.
// Zależności: interfejsy operacji na systemie plików i łączenia ścieżek środowiska
//   uruchomieniowego, typ błędu domeny ze sektora współdzielonego, definicje poświadczeń z
//   modułu credentials oraz skład poświadczeń i konfiguracja warstwy kryptografii.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { chmod, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { hash } from "../crypto/hash.ts";
import { createKeychain, EncryptedFileKeychain, resolveKeychainBackend } from "../crypto/keychain/index.ts";
import type { Keychain, KeychainDeps } from "../crypto/keychain/index.ts";
import { resolveCryptoConfig } from "../crypto/settings.ts";
import type { EnvSource } from "../config/env.ts";
import { DanacoError } from "../shared/index.ts";
import { isStoredCredentials } from "./credentials.ts";
import type { OAuthCredentials, StoredCredentials } from "./credentials.ts";

/** Prawa dostępu pliku poświadczeń ograniczające odczyt i zapis do konta pliku. */
const FILE_MODE = 0o600;

/** Prawa dostępu katalogu poświadczeń ograniczające dostęp do konta katalogu. */
const DIR_MODE = 0o700;

/**
 * Wynik operacji warunkowego zapisu: `saved` oznacza zapis nowych poświadczeń, `adopted`
 * przyjęcie poświadczeń zapisanych w międzyczasie przez inny proces, a `save_failed`
 * niepowodzenie zapisu.
 */
type CompareAndWriteResult = "saved" | "adopted" | "save_failed";

/**
 * Abstrakcja magazynu poświadczeń. Udostępnia ścieżkę magazynu, odczyt tolerancyjny i ścisły,
 * zapis, warunkowy zapis odświeżonych poświadczeń oraz sprawdzenie, czy zawartość magazynu
 * zmieniła się poza bieżącym procesem.
 */
interface CredentialStore {
  readonly path: string;
  read(): Promise<StoredCredentials | null>;
  readStrict(): Promise<StoredCredentials | null>;
  write(credentials: StoredCredentials): Promise<void>;
  compareAndWrite(expectedRefreshToken: string, next: OAuthCredentials): Promise<CompareAndWriteResult>;
  changedOnDisk(): Promise<boolean>;
}

/**
 * Wyznacza ścieżkę pliku poświadczeń.
 *
 * @param explicit Jawnie wskazana ścieżka pliku; gdy podana, ma pierwszeństwo.
 * @param accountConfigDir Katalog konfiguracji konta; gdy brak, stosowany jest katalog domyślny w
 *   katalogu domowym.
 * @param home Katalog domowy użytkownika.
 * @returns Bezwzględna ścieżka pliku poświadczeń.
 */
function credentialsPath(explicit: string | undefined, accountConfigDir: string | undefined, home: string): string {
  if (explicit) return explicit;
  return join(accountConfigDir ?? join(home, ".danaco"), "credentials.json");
}

/**
 * Odczyt tolerancyjny zwraca null dla pliku brakującego lub uszkodzonego, a ścisły zgłasza błąd.
 * Zapis trafia najpierw do pliku tymczasowego i dopiero potem atomowo go podmienia.
 */
class FileCredentialStore implements CredentialStore {
  readonly path: string;
  #mtime = -1;
  #cached: StoredCredentials | null = null;
  constructor(path: string) {
    this.path = path;
  }
  /**
   * Odczytuje poświadczenia w trybie tolerancyjnym.
   *
   * @returns Zapisane poświadczenia albo null, gdy plik nie istnieje lub jest nieczytelny.
   */
  async read(): Promise<StoredCredentials | null> {
    try {
      return await this.readStrict();
    } catch {
      return null;
    }
  }
  /**
   * Odczytuje poświadczenia w trybie ścisłym, wykorzystując bufor zależny od znacznika czasu pliku.
   *
   * @returns Zapisane poświadczenia albo null, gdy plik nie istnieje.
   * @throws DanacoError o kodzie CREDENTIALS_UNREADABLE, gdy pliku nie można odczytać, albo
   *   CREDENTIALS_MALFORMED, gdy zawartość nie jest poprawnym rekordem poświadczeń.
   */
  async readStrict(): Promise<StoredCredentials | null> {
    let mtime: number;
    try {
      mtime = (await stat(this.path)).mtimeMs;
    } catch {
      this.#mtime = -1;
      this.#cached = null;
      return null;
    }
    if (mtime === this.#mtime && this.#cached) return this.#cached;
    let parsed: unknown;
    try {
      parsed = JSON.parse(await readFile(this.path, "utf8"));
    } catch (cause) {
      throw new DanacoError("CREDENTIALS_UNREADABLE", `credentials file is unreadable: ${this.path}`, { cause });
    }
    if (!isStoredCredentials(parsed)) throw new DanacoError("CREDENTIALS_MALFORMED", `credentials file is malformed: ${this.path}`);
    this.#mtime = mtime;
    this.#cached = parsed;
    return parsed;
  }
  /**
   * Zapisuje poświadczenia atomowo przez plik tymczasowy i jego podmianę.
   *
   * @param credentials Poświadczenia do utrwalenia.
   * @throws Błąd operacji na systemie plików, gdy zapisu nie udało się dokończyć.
   * @sideeffect Tworzy katalog nadrzędny, zapisuje plik z prawami 0600 oraz aktualizuje bufor.
   */
  async write(credentials: StoredCredentials): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true, mode: DIR_MODE });
    const temporary = `${this.path}.tmp.${process.pid.toString(16)}`;
    try {
      await writeFile(temporary, JSON.stringify(credentials, null, 2), { mode: FILE_MODE });
      await chmod(temporary, FILE_MODE);
      await rename(temporary, this.path);
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
    this.#mtime = (await stat(this.path)).mtimeMs;
    this.#cached = credentials;
  }
  /**
   * Zapisuje odświeżone poświadczenia tylko wtedy, gdy zapisany token odświeżenia odpowiada
   * oczekiwanemu; rekord z innym tokenem odświeżenia pochodzi od innego procesu i nie jest
   * nadpisywany.
   *
   * @param expectedRefreshToken Token odświeżenia oczekiwany w zapisanym rekordzie.
   * @param next Poświadczenia do zapisania po pomyślnym porównaniu.
   * @returns `saved` po zapisie, `adopted` gdy wykryto rekord innego procesu, albo `save_failed`
   *   po niepowodzeniu zapisu.
   * @sideeffect Może zapisać plik poświadczeń i zaktualizować bufor.
   */
  async compareAndWrite(expectedRefreshToken: string, next: OAuthCredentials): Promise<CompareAndWriteResult> {
    try {
      const current = (await this.read())?.danacoOauth;
      if (current && current.refreshToken !== "" && current.refreshToken !== expectedRefreshToken) return "adopted";
      await this.write({ danacoOauth: next });
      return "saved";
    } catch {
      return "save_failed";
    }
  }
  /**
   * Sprawdza, czy plik poświadczeń został zmieniony poza bieżącym procesem.
   *
   * @returns Prawda, gdy znacznik czasu pliku różni się od ostatnio odnotowanego albo gdy plik
   *   zniknął po wcześniejszym odczycie; w przeciwnym razie fałsz.
   */
  async changedOnDisk(): Promise<boolean> {
    try {
      return (await stat(this.path)).mtimeMs !== this.#mtime;
    } catch {
      return this.#mtime !== -1;
    }
  }
}

/**
 * Pamięciowa implementacja magazynu poświadczeń przeznaczona do testów. Przechowuje poświadczenia
 * w pamięci procesu i wykrywa zmiany za pomocą licznika wersji zamiast znacznika czasu pliku.
 */
class MemoryCredentialStore implements CredentialStore {
  readonly path = "memory:";
  #value: StoredCredentials | null;
  #version = 0;
  #seen = 0;
  constructor(initial: StoredCredentials | null = null) {
    this.#value = initial;
  }
  async read(): Promise<StoredCredentials | null> {
    this.#seen = this.#version;
    return this.#value;
  }
  async readStrict(): Promise<StoredCredentials | null> {
    return this.read();
  }
  async write(credentials: StoredCredentials): Promise<void> {
    this.#value = credentials;
    this.#version += 1;
    this.#seen = this.#version;
  }
  async compareAndWrite(expectedRefreshToken: string, next: OAuthCredentials): Promise<CompareAndWriteResult> {
    const current = this.#value?.danacoOauth;
    if (current && current.refreshToken !== "" && current.refreshToken !== expectedRefreshToken) return "adopted";
    await this.write({ danacoOauth: next });
    return "saved";
  }
  async changedOnDisk(): Promise<boolean> {
    return this.#version !== this.#seen;
  }
  /**
   * Zapisuje poświadczenia w sposób naśladujący zmianę wprowadzoną przez inny proces, zwiększając
   * licznik wersji bez odnotowania jej jako zaobserwowanej.
   *
   * @param credentials Poświadczenia do zapisania.
   * @sideeffect Podmienia przechowywaną wartość i zwiększa licznik wersji.
   */
  externalWrite(credentials: StoredCredentials): void {
    this.#value = credentials;
    this.#version += 1;
  }
}

/** Rodzaj powiadomienia składu poświadczeń: przejście na plik zaszyfrowany, migracja albo jej niepowodzenie. */
type StoreNoticeKind = "fallback_encrypted_file" | "migrated_legacy_file" | "migration_failed";

/** Powiadomienie o zdarzeniu składu poświadczeń: rodzaj, backend, którego dotyczy, oraz czytelny opis. */
interface StoreNotice {
  kind: StoreNoticeKind;
  backend: string;
  message: string;
}

/** Opcje składu poświadczeń w składzie systemowym. */
interface KeychainCredentialStoreOptions {
  /** Skład podstawowy, zwykle skład systemowy platformy. */
  primary: Keychain;
  /** Skład zastępczy, używany po niedostępności składu podstawowego; zwykle plik zaszyfrowany. */
  fallback: Keychain;
  /** Ścieżka dotychczasowego pliku jawnego z poświadczeniami, z którego następuje migracja. */
  legacyPath: string;
  /** Nazwa konta, pod którą poświadczenia są zapisywane w składzie. */
  account: string;
  /** Odbiornik powiadomień o przejściu na skład zastępczy i o migracji. */
  onNotice?: (notice: StoreNotice) => void;
}

/**
 * Magazyn poświadczeń w składzie systemowym. Poświadczenia są serializowane do JSON i zapisywane
 * jako jeden sekret konta. Gdy skład podstawowy nie działa, magazyn przechodzi na skład
 * zastępczy, zgłasza to powiadomieniem i do końca życia obiektu zapisuje w składzie zastępczym.
 * Odczyt sprawdza skład podstawowy, następnie zastępczy, a w końcu dotychczasowy plik jawny;
 * znalezione w nim poświadczenia są migrowane i po potwierdzeniu zapisu plik jawny jest usuwany.
 */
class KeychainCredentialStore implements CredentialStore {
  readonly path: string;
  readonly #primary: Keychain;
  readonly #fallback: Keychain;
  readonly #legacy: FileCredentialStore;
  readonly #legacyPath: string;
  readonly #account: string;
  readonly #onNotice: ((notice: StoreNotice) => void) | undefined;
  readonly #notices: StoreNotice[] = [];
  #degraded = false;
  #lastRaw: string | undefined;
  constructor(options: KeychainCredentialStoreOptions) {
    this.#primary = options.primary;
    this.#fallback = options.fallback;
    this.#legacyPath = options.legacyPath;
    this.#legacy = new FileCredentialStore(options.legacyPath);
    this.#account = options.account;
    this.#onNotice = options.onNotice;
    this.path = `${options.primary.backend}:${options.account}`;
  }
  /** Powiadomienia zgłoszone od utworzenia magazynu, w kolejności wystąpienia. */
  get notices(): readonly StoreNotice[] {
    return this.#notices;
  }
  /** Nazwa składu, w którym magazyn aktualnie zapisuje poświadczenia. */
  get activeBackend(): string {
    return this.#degraded ? this.#fallback.backend : this.#primary.backend;
  }
  /**
   * Rejestruje powiadomienie i przekazuje je odbiornikowi; błąd odbiornika nie przerywa operacji.
   *
   * @param notice Powiadomienie do zarejestrowania.
   * @sideeffect Dopisuje powiadomienie do listy i wywołuje odbiornik.
   */
  #notify(notice: StoreNotice): void {
    this.#notices.push(notice);
    try {
      this.#onNotice?.(notice);
    } catch {
      // Odbiornik powiadomień nie może zakłócić działania magazynu.
    }
  }
  /**
   * Przełącza magazyn na skład zastępczy po niepowodzeniu składu podstawowego i zgłasza to
   * jednokrotnie powiadomieniem.
   *
   * @param operation Nazwa operacji, która zawiodła.
   * @param cause Błąd składu podstawowego.
   * @sideeffect Ustawia tryb zastępczy i rejestruje powiadomienie.
   */
  #degrade(operation: string, cause: unknown): void {
    if (this.#degraded) return;
    this.#degraded = true;
    const reason = cause instanceof Error ? cause.message : String(cause);
    this.#notify({
      kind: "fallback_encrypted_file",
      backend: this.#fallback.backend,
      message: `skład ${this.#primary.backend} niedostępny przy operacji „${operation}” (${reason}); poświadczenia są przechowywane w pliku zaszyfrowanym (${this.#fallback.backend})`,
    });
  }
  /**
   * Odczytuje surowy zapis poświadczeń ze składu podstawowego, a przy jego braku ze składu
   * zastępczego.
   *
   * @returns Surowy zapis JSON albo wartość pominięta, gdy żaden skład go nie zawiera.
   * @throws DanacoError o kodzie CREDENTIALS_UNREADABLE, gdy skład zastępczy nie daje się odczytać.
   */
  async #readRaw(): Promise<string | undefined> {
    if (!this.#degraded) {
      try {
        const value = await this.#primary.get(this.#account);
        if (value !== undefined) return value;
      } catch (cause) {
        this.#degrade("odczyt", cause);
      }
    }
    try {
      return await this.#fallback.get(this.#account);
    } catch (cause) {
      throw new DanacoError("CREDENTIALS_UNREADABLE", `credentials store is unreadable: ${this.#fallback.backend}`, { cause });
    }
  }
  /**
   * Zapisuje surowy zapis poświadczeń w składzie podstawowym, a po jego niepowodzeniu w składzie
   * zastępczym. Po udanym zapisie w składzie podstawowym usuwa przestarzały wpis ze składu
   * zastępczego.
   *
   * @param raw Surowy zapis JSON poświadczeń.
   * @throws Błąd składu zastępczego, gdy zapis w nim zawiedzie.
   * @sideeffect Zapisuje sekret w składzie, może przełączyć magazyn na skład zastępczy.
   */
  async #persist(raw: string): Promise<void> {
    if (!this.#degraded) {
      try {
        await this.#primary.set(this.#account, raw);
        await this.#fallback.delete(this.#account).catch(() => false);
        this.#lastRaw = raw;
        return;
      } catch (cause) {
        this.#degrade("zapis", cause);
      }
    }
    await this.#fallback.set(this.#account, raw);
    this.#lastRaw = raw;
  }
  /**
   * Migruje poświadczenia z dotychczasowego pliku jawnego do składu. Plik jawny jest usuwany
   * dopiero po odczytaniu zapisanej wartości z powrotem; po niepowodzeniu pozostaje nietknięty.
   *
   * @param credentials Poświadczenia odczytane z pliku jawnego.
   * @sideeffect Zapisuje sekret w składzie, usuwa plik jawny i rejestruje powiadomienie.
   */
  async #migrate(credentials: StoredCredentials): Promise<void> {
    const raw = JSON.stringify(credentials);
    try {
      await this.#persist(raw);
      if ((await this.#readRaw()) !== raw) throw new Error("zapisana wartość nie zgadza się z migrowaną");
      await rm(this.#legacyPath, { force: true });
      this.#notify({
        kind: "migrated_legacy_file",
        backend: this.activeBackend,
        message: `poświadczenia przeniesiono z pliku ${this.#legacyPath} do składu ${this.activeBackend}; plik jawny usunięto`,
      });
    } catch (cause) {
      this.#notify({
        kind: "migration_failed",
        backend: this.activeBackend,
        message: `migracja pliku ${this.#legacyPath} nie powiodła się (${cause instanceof Error ? cause.message : String(cause)}); plik pozostawiono bez zmian`,
      });
    }
  }
  /**
   * Odczytuje poświadczenia w trybie tolerancyjnym.
   *
   * @returns Zapisane poświadczenia albo null, gdy ich brak lub zapis jest nieczytelny.
   */
  async read(): Promise<StoredCredentials | null> {
    try {
      return await this.readStrict();
    } catch {
      return null;
    }
  }
  /**
   * Odczytuje poświadczenia w trybie ścisłym: ze składu podstawowego, zastępczego, a w ostateczności
   * z dotychczasowego pliku jawnego, który jest wtedy migrowany.
   *
   * @returns Zapisane poświadczenia albo null, gdy nie zapisano ich nigdzie.
   * @throws DanacoError o kodzie CREDENTIALS_MALFORMED, gdy zapis nie jest poprawnym rekordem
   *   poświadczeń, albo CREDENTIALS_UNREADABLE, gdy skład zastępczy lub plik jawny jest nieczytelny.
   */
  async readStrict(): Promise<StoredCredentials | null> {
    const raw = await this.#readRaw();
    if (raw !== undefined) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch (cause) {
        throw new DanacoError("CREDENTIALS_MALFORMED", `credentials in ${this.path} are malformed`, { cause });
      }
      if (!isStoredCredentials(parsed)) throw new DanacoError("CREDENTIALS_MALFORMED", `credentials in ${this.path} are malformed`);
      this.#lastRaw = raw;
      return parsed;
    }
    const legacy = await this.#legacy.readStrict();
    if (legacy === null) {
      this.#lastRaw = undefined;
      return null;
    }
    await this.#migrate(legacy);
    return legacy;
  }
  /**
   * Zapisuje poświadczenia w składzie i usuwa dotychczasowy plik jawny, jeśli istnieje.
   *
   * @param credentials Poświadczenia do utrwalenia.
   * @throws Błąd składu zastępczego, gdy zapis nie powiódł się w żadnym składzie.
   * @sideeffect Zapisuje sekret w składzie i usuwa plik jawny.
   */
  async write(credentials: StoredCredentials): Promise<void> {
    await this.#persist(JSON.stringify(credentials));
    await rm(this.#legacyPath, { force: true }).catch(() => undefined);
  }
  /**
   * Zapisuje odświeżone poświadczenia tylko wtedy, gdy zapisany token odświeżenia odpowiada
   * oczekiwanemu; rekord z innym tokenem odświeżenia pochodzi od innego procesu i nie jest nadpisywany.
   *
   * @param expectedRefreshToken Token odświeżenia oczekiwany w zapisanym rekordzie.
   * @param next Poświadczenia do zapisania po pomyślnym porównaniu.
   * @returns `saved` po zapisie, `adopted` gdy wykryto rekord innego procesu, albo `save_failed`
   *   po niepowodzeniu zapisu.
   */
  async compareAndWrite(expectedRefreshToken: string, next: OAuthCredentials): Promise<CompareAndWriteResult> {
    try {
      const current = (await this.read())?.danacoOauth;
      if (current && current.refreshToken !== "" && current.refreshToken !== expectedRefreshToken) return "adopted";
      await this.write({ danacoOauth: next });
      return "saved";
    } catch {
      return "save_failed";
    }
  }
  /**
   * Sprawdza, czy zawartość składu zmieniła się poza bieżącym procesem.
   *
   * @returns Prawda, gdy odczytany zapis różni się od ostatnio zaobserwowanego albo nie daje się
   *   odczytać; w przeciwnym razie fałsz.
   */
  async changedOnDisk(): Promise<boolean> {
    try {
      return (await this.#readRaw()) !== this.#lastRaw;
    } catch {
      return true;
    }
  }
}

/** Opcje fabryki magazynu poświadczeń: źródło środowiska, wstrzykiwane składy oraz odbiornik powiadomień. */
interface CreateCredentialStoreOptions {
  env?: EnvSource;
  /** Skład podstawowy; jego podanie włącza magazyn w składzie niezależnie od zmiennej środowiska. */
  keychain?: Keychain;
  /** Skład zastępczy; domyślnie plik zaszyfrowany obok pliku poświadczeń. */
  fallback?: Keychain;
  deps?: KeychainDeps;
  onNotice?: (notice: StoreNotice) => void;
}

/** Rozszerzenie nazwy pliku zaszyfrowanego składu zastępczego. */
const ENCRYPTED_SUFFIX = ".enc";

/**
 * Wybiera magazyn poświadczeń dla wskazanego pliku. Bez jawnie ustawionej zmiennej
 * DANACO_CRYPTO_KEYCHAIN_BACKEND (i bez wstrzykniętego składu) zwraca dotychczasowy magazyn
 * plikowy, więc zachowanie istniejących wdrożeń nie zmienia się. Wartość `file` także wybiera
 * magazyn plikowy z prawami 0600. Pozostałe wartości wybierają skład systemowy platformy z
 * jawnym przejściem na plik zaszyfrowany i migracją z dotychczasowego pliku.
 *
 * @param path Ścieżka dotychczasowego pliku poświadczeń.
 * @param options Opcje fabryki.
 * @returns Magazyn poświadczeń odpowiedni dla konfiguracji.
 */
function createCredentialStore(path: string, options: CreateCredentialStoreOptions = {}): CredentialStore {
  const env = options.env ?? process.env;
  const requested = env["DANACO_CRYPTO_KEYCHAIN_BACKEND"]?.trim();
  const injected = options.keychain;
  if (injected === undefined && (requested === undefined || requested === "")) return new FileCredentialStore(path);
  const config = resolveCryptoConfig(env);
  const platform = options.deps?.platform ?? process.platform;
  if (injected === undefined && resolveKeychainBackend(config.keychainBackend, platform) === "file") return new FileCredentialStore(path);
  const primary = injected ?? createKeychain(config, options.deps ?? {});
  const fallback = options.fallback ?? new EncryptedFileKeychain(path.replace(/\.json$/, "") + ENCRYPTED_SUFFIX);
  return new KeychainCredentialStore({
    primary,
    fallback,
    legacyPath: path,
    account: "oauth-" + hash(path).slice(0, 16),
    ...(options.onNotice !== undefined && { onNotice: options.onNotice }),
  });
}

export type { CredentialStore, CompareAndWriteResult, StoreNotice, StoreNoticeKind, KeychainCredentialStoreOptions, CreateCredentialStoreOptions };
export { FILE_MODE, DIR_MODE, credentialsPath, FileCredentialStore, MemoryCredentialStore, KeychainCredentialStore, createCredentialStore };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
