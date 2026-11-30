// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// ============================================================================
// Moduł: crypto/keychain/encrypted-file
// Odpowiedzialność: Moduł udostępnia backend składu poświadczeń przechowujący sekrety
//   w pliku zaszyfrowanym szyfrem AES-256-GCM. Backend jest przeznaczony jako rozwiązanie
//   zastępcze, gdy skład systemowy jest niedostępny. Klucz szyfrujący pochodzi z hasła
//   (derywacja scrypt) albo z osobnego pliku klucza z prawami 0600. Plik klucza chroni
//   zawartość pliku sekretów przed przypadkowym ujawnieniem, na przykład w kopii zapasowej,
//   lecz nie chroni przed procesem działającym z uprawnieniami tego samego konta.
// Zależności: operacje na systemie plików i prymitywy kryptograficzne środowiska
//   uruchomieniowego, typ błędu warstwy kryptografii oraz kontrakt składu poświadczeń.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Official.
// ============================================================================

import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { CryptoError } from "../errors.ts";
import type { Keychain } from "./types.ts";

/** Prawa dostępu pliku sekretów i pliku klucza, ograniczone do konta właściwego dla pliku. */
const FILE_MODE = 0o600;
/** Prawa dostępu katalogu nadrzędnego pliku sekretów. */
const DIR_MODE = 0o700;
/** Długość klucza szyfru AES-256 w bajtach. */
const KEY_BYTES = 32;
/** Długość wektora inicjującego trybu GCM w bajtach. */
const IV_BYTES = 12;
/** Długość soli derywacji klucza z hasła w bajtach. */
const SALT_BYTES = 16;
/** Wersja formatu pliku zaszyfrowanego. */
const FORMAT_VERSION = 1;

/** Odwzorowanie nazw kont na wartości sekretów przechowywane w zaszyfrowanym pliku. */
type SecretMap = Record<string, string>;

/**
 * Opcje backendu: hasło, z którego wyprowadzany jest klucz, albo ścieżka pliku klucza.
 * Gdy nie podano hasła, klucz jest odczytywany z pliku klucza i tworzony przy pierwszym zapisie.
 */
interface EncryptedFileOptions {
  passphrase?: string;
  keyPath?: string;
}

/** Układ pliku zaszyfrowanego: wersja formatu, źródło klucza, sól, wektor, znacznik i szyfrogram. */
interface Envelope {
  version: number;
  cipher: "aes-256-gcm";
  kdf: "scrypt" | "keyfile";
  salt: string;
  iv: string;
  tag: string;
  data: string;
}

/**
 * Sprawdza, czy wartość jest poprawnie zbudowaną kopertą pliku zaszyfrowanego.
 *
 * @param value Wartość otrzymana z rozkładu pliku.
 * @returns Wartość logiczna zawężająca typ do koperty pliku.
 */
function isEnvelope(value: unknown): value is Envelope {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    record.version === FORMAT_VERSION &&
    record.cipher === "aes-256-gcm" &&
    (record.kdf === "scrypt" || record.kdf === "keyfile") &&
    typeof record.salt === "string" &&
    typeof record.iv === "string" &&
    typeof record.tag === "string" &&
    typeof record.data === "string"
  );
}

/**
 * Backend składu poświadczeń przechowujący sekrety w pliku zaszyfrowanym AES-256-GCM.
 * Brak pliku oznacza pusty zbiór sekretów, natomiast plik, którego nie da się odszyfrować,
 * jest zgłaszany błędem, aby kolejny zapis nie zniszczył istniejących danych.
 */
class EncryptedFileKeychain implements Keychain {
  /** Nazwa backendu realizującego kontrakt składu poświadczeń. */
  readonly backend = "encrypted-file";
  /** Ścieżka pliku, w którym przechowywane są zaszyfrowane sekrety. */
  readonly path: string;
  /** Ścieżka pliku klucza używanego, gdy nie podano hasła. */
  readonly keyPath: string;
  readonly #passphrase: string | undefined;
  /**
   * Tworzy backend zaszyfrowanego pliku dla wskazanej ścieżki.
   *
   * @param path Ścieżka pliku przechowującego zaszyfrowane sekrety.
   * @param options Opcje klucza: hasło albo ścieżka pliku klucza; domyślnie plik klucza
   *   obok pliku sekretów, z rozszerzeniem „.key”.
   */
  constructor(path: string, options: EncryptedFileOptions = {}) {
    this.path = path;
    this.keyPath = options.keyPath ?? path + ".key";
    this.#passphrase = options.passphrase;
  }
  /**
   * Odczytuje klucz z pliku klucza, a gdy go brak i wskazano tworzenie, generuje nowy klucz
   * i zapisuje go wyłącznie wtedy, gdy plik nie został w międzyczasie utworzony przez inny proces.
   *
   * @param create Prawda, gdy brakujący klucz ma zostać utworzony.
   * @returns Obietnica rozwiązywana kluczem albo wartością pominiętą, gdy klucza brak i nie ma go tworzyć.
   * @throws CryptoError, gdy plik klucza ma niepoprawną długość.
   */
  async #fileKey(create: boolean): Promise<Buffer | undefined> {
    const read = async (): Promise<Buffer | undefined> => {
      try {
        return Buffer.from((await readFile(this.keyPath, "utf8")).trim(), "hex");
      } catch {
        return undefined;
      }
    };
    let key = await read();
    if (key === undefined && create) {
      await mkdir(dirname(this.keyPath), { recursive: true, mode: DIR_MODE });
      try {
        await writeFile(this.keyPath, randomBytes(KEY_BYTES).toString("hex"), { mode: FILE_MODE, flag: "wx" });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
      key = await read();
    }
    if (key !== undefined && key.length !== KEY_BYTES) throw new CryptoError("ERR_CRYPTO_KEYFILE_INVALID", "plik klucza ma niepoprawną długość: " + this.keyPath);
    return key;
  }
  /**
   * Wyznacza klucz szyfrujący dla podanego źródła klucza.
   *
   * @param kdf Źródło klucza zapisane w kopercie albo wybrane przy zapisie.
   * @param salt Sól derywacji z hasła.
   * @param create Prawda, gdy brakujący plik klucza ma zostać utworzony.
   * @returns Obietnica rozwiązywana kluczem szyfrującym.
   * @throws CryptoError, gdy brak hasła albo pliku klucza wymaganego przez kopertę.
   */
  async #key(kdf: Envelope["kdf"], salt: Buffer, create: boolean): Promise<Buffer> {
    if (kdf === "scrypt") {
      if (this.#passphrase === undefined) throw new CryptoError("ERR_CRYPTO_PASSPHRASE_REQUIRED", "plik jest zaszyfrowany hasłem, którego nie podano: " + this.path);
      return scryptSync(this.#passphrase, salt, KEY_BYTES);
    }
    const key = await this.#fileKey(create);
    if (key === undefined) throw new CryptoError("ERR_CRYPTO_KEYFILE_MISSING", "brak pliku klucza wymaganego do odszyfrowania: " + this.keyPath);
    return key;
  }
  /**
   * Odczytuje i odszyfrowuje zawartość pliku. Brak pliku daje pusty zbiór sekretów.
   *
   * @returns Obietnica rozwiązywana odwzorowaniem nazw kont na sekrety.
   * @throws CryptoError, gdy plik jest uszkodzony, klucz jest niepoprawny albo go brakuje.
   */
  async #read(): Promise<SecretMap> {
    let raw: string;
    try {
      raw = await readFile(this.path, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
      throw new CryptoError("ERR_CRYPTO_KEYCHAIN_FILE_UNREADABLE", "nie można odczytać pliku sekretów: " + this.path, { cause: error });
    }
    let envelope: unknown;
    try {
      envelope = JSON.parse(raw);
    } catch (cause) {
      throw new CryptoError("ERR_CRYPTO_KEYCHAIN_FILE_MALFORMED", "plik sekretów jest uszkodzony: " + this.path, { cause });
    }
    if (!isEnvelope(envelope)) throw new CryptoError("ERR_CRYPTO_KEYCHAIN_FILE_MALFORMED", "plik sekretów ma nieznany format: " + this.path);
    const key = await this.#key(envelope.kdf, Buffer.from(envelope.salt, "base64"), false);
    try {
      const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(envelope.iv, "base64"));
      decipher.setAuthTag(Buffer.from(envelope.tag, "base64"));
      const plain = Buffer.concat([decipher.update(Buffer.from(envelope.data, "base64")), decipher.final()]).toString("utf8");
      const parsed: unknown = JSON.parse(plain);
      return typeof parsed === "object" && parsed !== null ? (parsed as SecretMap) : {};
    } catch (cause) {
      throw new CryptoError("ERR_CRYPTO_KEYCHAIN_DECRYPT_FAILED", "nie udało się odszyfrować pliku sekretów: " + this.path, { cause });
    }
  }
  /**
   * Szyfruje odwzorowanie sekretów i zapisuje je atomowo: plik tymczasowy z właściwymi
   * prawami, a następnie zmiana jego nazwy na docelową.
   *
   * @param map Odwzorowanie nazw kont na sekrety do zapisania.
   * @returns Obietnica rozwiązywana po zapisaniu zawartości.
   * @throws Błąd operacji plikowej albo CryptoError, gdy zapisu nie można dokończyć.
   */
  async #write(map: SecretMap): Promise<void> {
    const kdf: Envelope["kdf"] = this.#passphrase === undefined ? "keyfile" : "scrypt";
    const salt = randomBytes(SALT_BYTES);
    const key = await this.#key(kdf, salt, true);
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const data = Buffer.concat([cipher.update(JSON.stringify(map), "utf8"), cipher.final()]);
    const envelope: Envelope = {
      version: FORMAT_VERSION,
      cipher: "aes-256-gcm",
      kdf,
      salt: salt.toString("base64"),
      iv: iv.toString("base64"),
      tag: cipher.getAuthTag().toString("base64"),
      data: data.toString("base64"),
    };
    await mkdir(dirname(this.path), { recursive: true, mode: DIR_MODE });
    const temporary = this.path + ".tmp." + process.pid.toString(16);
    try {
      await writeFile(temporary, JSON.stringify(envelope), { mode: FILE_MODE });
      await chmod(temporary, FILE_MODE);
      await rename(temporary, this.path);
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
  }
  /**
   * Odczytuje sekret powiązany z kontem.
   *
   * @param account Nazwa konta, którego sekret jest odczytywany.
   * @returns Obietnica rozwiązywana sekretem albo wartością pominiętą, gdy konto nie ma sekretu.
   * @throws CryptoError, gdy plik sekretów nie daje się odszyfrować.
   */
  async get(account: string): Promise<string | undefined> {
    return (await this.#read())[account];
  }
  /**
   * Zapisuje sekret powiązany z kontem, nadpisując istniejącą wartość.
   *
   * @param account Nazwa konta, dla którego zapisywany jest sekret.
   * @param secret Wartość sekretu do zapisania.
   * @returns Obietnica rozwiązywana po zapisaniu sekretu.
   * @throws CryptoError, gdy istniejący plik sekretów nie daje się odszyfrować.
   */
  async set(account: string, secret: string): Promise<void> {
    const map = await this.#read();
    map[account] = secret;
    await this.#write(map);
  }
  /**
   * Usuwa sekret powiązany z kontem.
   *
   * @param account Nazwa konta, którego sekret jest usuwany.
   * @returns Obietnica rozwiązywana wartością logiczną: prawda, gdy sekret istniał i został
   *   usunięty; fałsz, gdy konto nie miało zapisanego sekretu.
   * @throws CryptoError, gdy plik sekretów nie daje się odszyfrować.
   */
  async delete(account: string): Promise<boolean> {
    const map = await this.#read();
    if (!(account in map)) return false;
    delete map[account];
    await this.#write(map);
    return true;
  }
  /**
   * Wylicza nazwy kont, dla których skład przechowuje sekrety.
   *
   * @returns Obietnica rozwiązywana listą nazw kont.
   * @throws CryptoError, gdy plik sekretów nie daje się odszyfrować.
   */
  async list(): Promise<string[]> {
    return Object.keys(await this.#read());
  }
}

export { EncryptedFileKeychain };
export type { EncryptedFileOptions };

// ----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; redystrybucja i użycie poza warunkami licencji
// Danaco Official są zabronione.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku: crypto/keychain/encrypted-file.
// ----------------------------------------------------------------------------
