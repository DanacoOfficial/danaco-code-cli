// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: access-key-command (sektor auth Danaco Code).
// Odpowiedzialność: moduł realizuje nieinteraktywne polecenie `danaco-code access-key` zapisujące,
//   sprawdzające i usuwające klucz dostępu konta Danaco w magazynie kluczy. Klucz jest czytany ze
//   standardowego wejścia albo z pliku, nigdy z argumentów wiersza poleceń, bez pytań do użytkownika i
//   bez przeglądarki. Wyjście nie zawiera klucza.
// Zależności: zestaw kluczy konfiguracji sektora SDK, wybór źródła klucza i zapis do magazynu z modułu
//   user-credential, typ błędu domeny oraz magazyn poświadczeń sektora auth.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readFileSync } from "node:fs";
import type { EnvSource } from "../config/index.ts";

import { DanacoError } from "../shared/index.ts";
import { openStore, resolveUserCredential, storeAccessKey } from "./user-credential.ts";
import type { TokenStore } from "./token-store.ts";

/**
 * Ten opis zawiera zależności polecenia wstrzykiwane na potrzeby testów: źródło środowiska, odczyt standardowego wejścia
 * (całość tekstu), informacja o terminalu na wejściu, odczyt pliku, katalog domowy oraz zapis wierszy
 * na standardowe wyjście i standardowe wyjście błędów.
 */
interface AccessKeyCommandDeps {
  env: EnvSource;
  readStdin: () => Promise<string>;
  stdinIsTerminal: boolean;
  readFile?: (path: string) => string;
  home?: string;
  store?: TokenStore;
  out: (line: string) => void;
  err: (line: string) => void;
}

/** Opis użycia polecenia; nie zawiera przykładowego klucza w argumencie. */
const ACCESS_KEY_USAGE = [
  "Usage: danaco-code access-key <set|status|clear> [--file <path>]",
  "  set      stores the access key of the Danaco account in the key store; the key is read from",
  "           standard input or from the file named by --file, never from an argument",
  "  status   reports which source supplies the access key, without printing the key",
  "  clear    removes the stored access key from the key store",
  "Examples: danaco-code access-key set < key.txt     printf '%s' \"$KEY\" | danaco-code access-key set",
];

/** Odczytuje klucz z pliku albo ze standardowego wejścia; terminal bez pliku kończy się błędem zamiast pytania. */
async function readKeyInput(file: string | undefined, deps: AccessKeyCommandDeps): Promise<string> {
  if (file !== undefined) {
    try {
      return (deps.readFile ?? ((path) => readFileSync(path, "utf8")))(file).trim();
    } catch {
      throw new DanacoError("ACCESS_KEY_FILE_UNREADABLE", `The access key file cannot be read: ${file}`);
    }
  }
  if (deps.stdinIsTerminal) throw new DanacoError("ACCESS_KEY_INPUT_MISSING", "No access key was supplied: pipe the key to standard input or use --file <path>; the command does not ask for it.");
  return (await deps.readStdin()).trim();
}

/** Rozbiera argumenty podkomendy; wyłącznie opcja --file jest dopuszczona, a nadmiarowy argument nie może być kluczem. */
function parseOptions(args: readonly string[]): { file: string | undefined } {
  let file: string | undefined;
  for (let index = 0; index < args.length; index += 1) {
    const value = args[index] ?? "";
    if (value === "--file") {
      file = args[(index += 1)];
      if (file === undefined || file === "") throw new DanacoError("ACCESS_KEY_USAGE", "The --file option needs a file path.");
    } else {
      throw new DanacoError("ACCESS_KEY_USAGE", "Unexpected argument: the access key is never accepted as an argument; use standard input or --file <path>.");
    }
  }
  return { file };
}

/**
 * Wykonuje polecenie `access-key`.
 *
 * @param argv Argumenty po nazwie polecenia: podkomenda i opcje.
 * @param deps Zależności polecenia.
 * @returns Kod wyjścia: 0 po powodzeniu, 1 po błędzie, 2 przy błędnym użyciu.
 */
async function runAccessKeyCommand(argv: readonly string[], deps: AccessKeyCommandDeps): Promise<number> {
  const sub = argv[0];
  if (sub !== "set" && sub !== "status" && sub !== "clear") {
    for (const line of ACCESS_KEY_USAGE) deps.err(line);
    return 2;
  }

  const storeDeps = { ...(deps.home !== undefined ? { home: deps.home } : {}), ...(deps.store !== undefined ? { store: deps.store } : {}), ...(deps.readFile !== undefined ? { readFile: deps.readFile } : {}) };
  try {
    if (sub === "set") {
      const { file } = parseOptions(argv.slice(1));
      const location = await storeAccessKey(await readKeyInput(file, deps), deps.env, storeDeps);
      deps.out(`The access key was stored (${location}).`);
      return 0;
    }
    parseOptions(argv.slice(1));
    if (sub === "clear") {
      const store = openStore(deps.env, storeDeps);
      await store.clear();
      deps.out(`The stored credentials were removed (${store.location()}).`);
      return 0;
    }
    const credential = await resolveUserCredential(deps.env, storeDeps);
    deps.out(credential === null ? "No access key is configured. Store one with `danaco-code access-key set`." : `The access key comes from the source: ${credential.source}.`);
    return credential === null ? 1 : 0;
  } catch (error) {
    deps.err(error instanceof DanacoError ? error.message : "The access key command failed.");
    return error instanceof DanacoError && error.code === "ACCESS_KEY_USAGE" ? 2 : 1;
  }
}

export type { AccessKeyCommandDeps };
export { runAccessKeyCommand, ACCESS_KEY_USAGE };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
