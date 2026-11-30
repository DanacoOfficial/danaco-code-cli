// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: access-key-inherit (sektor auth Danaco Code).
// Odpowiedzialność: moduł przekazuje klucz dostępu konta Danaco instancjom zdalnym uruchamianym przez
//   Code CLI przez SSH, także agentom zdalnym. Klucz jest przekazywany wyłącznie w środowisku procesu
//   zdalnego, bez względu na to, czy lokalnie pochodzi ze zmiennej, z pliku czy z magazynu kluczy; nie
//   trafia do wiersza poleceń ani do dzienników. Moduł wskazuje także zmienne, których wartości są
//   sekretem i wymagają przekazania poza wierszem poleceń.
// Zależności: źródło zmiennych środowiskowych sektora konfiguracji, zestaw kluczy konfiguracji sektora
//   SDK oraz wybór klucza dostępu z modułu user-credential.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { EnvSource } from "../config/index.ts";
import { resolveUserCredential } from "./user-credential.ts";
import type { UserCredentialDeps } from "./user-credential.ts";

/** Ta stała zawiera nazwę zmiennej środowiska, która niesie klucz dostępu konta Danaco. */
const ACCESS_KEY_VARIABLE = "DANACO_ACCESS_KEY";

/** Ta stała zawiera zmienne, których wartość jest sekretem. */
const SECRET_ENV_NAMES: ReadonlySet<string> = new Set([ACCESS_KEY_VARIABLE]);

/** Zmienne związane z lokalnym hostem, które nie mają sensu na hoście zdalnym: ścieżka pliku z kluczem. */
const HOST_BOUND_NAMES: ReadonlySet<string> = new Set(["DANACO_ACCESS_KEY_FILE"]);

/** Zwraca prawdę, gdy zmienna niesie sekret, którego nie wolno umieszczać w wierszu poleceń. */
function isSecretEnvName(name: string): boolean {
  return SECRET_ENV_NAMES.has(name);
}

/**
 * Uzupełnia środowisko procesu zdalnego o klucz dostępu konta. Zmiana dotyczy wyłącznie żądań
 * uruchamiających proces produktu, czyli niosących zmienne `DANACO_`; pozostałe żądania (na przykład
 * dostarczenie programu na host) wracają bez zmian. Klucz jest rozstrzygany lokalnie z dowolnego źródła
 * i podstawiany w zmiennej DANACO_ACCESS_KEY, a zmienne związane z lokalnym hostem (ścieżka pliku z
 * kluczem) i dawna nazwa klucza są usuwane, aby host zdalny nie szukał ich u siebie.
 *
 * @param env Środowisko żądania uruchomienia procesu albo wartość nieokreślona.
 * @param source Źródło zmiennych środowiskowych sesji lokalnej, z którego wynika konfiguracja klucza.
 * @param deps Zależności wyboru źródła klucza.
 * @returns Środowisko do przekazania procesowi zdalnemu.
 * @throws DanacoError, gdy wskazane lokalnie źródło klucza jest nieczytelne albo klucz jest niepoprawny.
 */
async function inheritAccessKey(
  env: Record<string, string | undefined> | undefined,
  source: EnvSource,
  deps: UserCredentialDeps = {},
): Promise<Record<string, string | undefined> | undefined> {
  if (env === undefined || !Object.keys(env).some((name) => name.startsWith("DANACO_"))) return env;
  const credential = await resolveUserCredential(source, deps);
  const inherited: Record<string, string | undefined> = { ...env };
  for (const name of HOST_BOUND_NAMES) delete inherited[name];
  if (credential === null) return inherited;
  inherited[ACCESS_KEY_VARIABLE] = await credential.getToken();
  return inherited;
}

export { inheritAccessKey, isSecretEnvName, ACCESS_KEY_VARIABLE, SECRET_ENV_NAMES };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
