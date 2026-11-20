// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: store (sektor auth Danaco Code).
// Odpowiedzialność: moduł udostępnia magazyn poświadczeń OAuth. Wariant plikowy przechowuje
//   poświadczenia w pliku z prawami 0600, stosuje zapis atomowy przez plik tymczasowy oraz
//   wykrywa zmiany wprowadzone przez inny proces. Wariant pamięciowy dostarcza równoważną
//   implementację na potrzeby testów jednostkowych.
// Zależności: interfejsy operacji na systemie plików i łączenia ścieżek środowiska
//   uruchomieniowego, typ błędu domeny ze sektora współdzielonego oraz definicje poświadczeń z
//   modułu credentials.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { chmod, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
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

export type { CredentialStore, CompareAndWriteResult };
export { FILE_MODE, DIR_MODE, credentialsPath, FileCredentialStore, MemoryCredentialStore };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
