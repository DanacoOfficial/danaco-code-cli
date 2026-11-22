// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: ssh-session/prepare (sektor pracy przez SSH Danaco Code CLI).
// Odpowiedzialność: moduł składa przygotowanie hosta do pracy przez SSH: rozpoznaje zapis hosta, sprawdza jego
//   obecność w konfiguracji SSH i wersję programu ssh, nawiązuje połączenie, rozpoznaje system hosta i zapewnia
//   Code CLI w tej samej wersji. Moduł wyznacza też środowisko procesu na hoście: klucz dostępu konta Danaco
//   trafia tam wyłącznie jako zmienna środowiska procesu i nigdy nie jest zapisywany na dysku hosta.
// Zależności: moduły ssh-session/*, auth/access-key-inherit oraz components/target.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ACCESS_KEY_VARIABLE, inheritAccessKey } from "../auth/access-key-inherit.ts";
import { API_URL_VARIABLE } from "../components/distribution.ts";
import type { FetchFunction } from "../components/distribution.ts";
import { currentComponentTarget } from "../components/target.ts";
import type { ComponentTarget } from "../components/target.ts";
import type { EnvSource } from "../config/env.ts";
import { isConfiguredHost } from "./config-hosts.ts";
import { checkLocalSsh, SshConnection } from "./connection.ts";
import { SshSessionError } from "./errors.ts";
import { ensureHostEngine, probeHost } from "./host-engine.ts";
import type { EngineStatus, HostInfo, RemoteEnvironment } from "./host-engine.ts";
import { parseHostSpec } from "./host-spec.ts";
import type { HostSpec } from "./host-spec.ts";

/** Interfejs opisuje opcje przygotowania hosta. */
interface PrepareOptions {
  readonly host: string;
  readonly env: EnvSource;
  readonly home: string;
  readonly version: string;
  readonly sshProgram: string;
  readonly controlDirectory?: string | undefined;
  readonly connectTimeoutS?: number;
  readonly aliveIntervalS?: number;
  readonly ownExecutable?: string | undefined;
  readonly ownTarget?: ComponentTarget | undefined;
  readonly fetcher?: FetchFunction | undefined;
  readonly publicKey?: string | undefined;
  readonly log?: ((line: string) => void) | undefined;
  readonly onStderr?: ((text: string) => void) | undefined;
}

/** Interfejs opisuje przygotowany host: połączenie, opis hosta, plik Code CLI na hoście i środowisko procesów zdalnych. */
interface PreparedHost {
  readonly spec: HostSpec;
  readonly connection: SshConnection;
  readonly info: HostInfo;
  readonly engine: EngineStatus;
  readonly environment: RemoteEnvironment;
}

const COMPILED = /\$bunfs|~BUN/.test(import.meta.url);

/**
 * Zwraca ścieżkę własnego pliku wykonywalnego, gdy Code CLI działa jako skompilowany plik, a w przeciwnym razie `undefined`.
 *
 * @returns Ścieżka pliku wykonywalnego procesu albo `undefined` przy uruchomieniu ze źródeł.
 */
function ownExecutablePath(): string | undefined {
  return COMPILED ? process.execPath : undefined;
}

/**
 * Wyznacza środowisko procesu na hoście.
 *
 * Klucz dostępu konta Danaco jest rozstrzygany lokalnie z dowolnego źródła i trafia do zmiennej DANACO_ACCESS_KEY
 * jako sekret przekazywany przez standardowe wejście procesu. Adres interfejsu produktu jest przekazywany, gdy jest
 * ustawiony lokalnie. Zmienna celu narzędzi jest ustawiona na `local`, aby Code CLI na hoście nie kierował narzędzi dalej.
 *
 * @param env Źródło zmiennych środowiskowych tego urządzenia.
 * @returns Zmienne jawne i sekrety procesu na hoście; bez klucza dostępu sekretów nie ma.
 */
async function remoteEnvironment(env: EnvSource): Promise<RemoteEnvironment> {
  const plain: Record<string, string> = { DANACO_REMOTE_TARGET: "local" };
  const url = (env[API_URL_VARIABLE] ?? "").trim();
  if (url !== "") plain[API_URL_VARIABLE] = url;
  const inherited = await inheritAccessKey({ DANACO_REMOTE_TARGET: "local" }, env).catch(() => undefined);
  const key = inherited?.[ACCESS_KEY_VARIABLE];
  return { env: plain, secrets: key === undefined || key === "" ? {} : { [ACCESS_KEY_VARIABLE]: key } };
}

/**
 * Przygotowuje host do pracy przez SSH.
 *
 * @param options Opcje przygotowania.
 * @returns Przygotowany host z otwartym połączeniem.
 * @throws SshSessionError o kodzie opisującym przyczynę: brak hosta w konfiguracji, odrzucony klucz, niezaufany klucz hosta, nieobsługiwany system, za stary program ssh albo błąd instalacji.
 */
async function prepareHost(options: PrepareOptions): Promise<PreparedHost> {
  const spec = parseHostSpec(options.host);
  if (spec.kind === "alias" && !isConfiguredHost(spec.label, options.home)) {
    throw new SshSessionError(
      "ERR_SSH_HOST_UNKNOWN",
      spec.label,
      `Host „${spec.label}” nie występuje w konfiguracji SSH (${options.home}/.ssh/config). Dodaj wpis Host albo podaj adres w postaci użytkownik@adres[:port].`,
    );
  }
  await checkLocalSsh(options.sshProgram, spec.label);
  const connection = new SshConnection({
    host: spec,
    sshProgram: options.sshProgram,
    controlDirectory: options.controlDirectory,
    connectTimeoutS: options.connectTimeoutS ?? 15,
    aliveIntervalS: options.aliveIntervalS ?? 15,
    onStderr: options.onStderr,
  });
  try {
    await connection.open();
    const environment = await remoteEnvironment(options.env);
    const info = await probeHost(connection);
    options.log?.(`Połączono z hostem „${spec.label}” (${info.system} ${info.machine}).`);
    const token = environment.secrets[ACCESS_KEY_VARIABLE];
    const engine = await ensureHostEngine(
      connection,
      info,
      {
        version: options.version,
        ownTarget: options.ownTarget ?? currentComponentTarget(),
        ownExecutable: "ownExecutable" in options ? options.ownExecutable : ownExecutablePath(),
        env: options.env,
        token,
        fetcher: options.fetcher,
        publicKey: options.publicKey,
        log: options.log,
      },
      environment,
    );
    return { spec, connection, info, engine, environment };
  } catch (error) {
    await connection.close();
    throw error;
  }
}

export { prepareHost, remoteEnvironment, ownExecutablePath };
export type { PrepareOptions, PreparedHost };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
