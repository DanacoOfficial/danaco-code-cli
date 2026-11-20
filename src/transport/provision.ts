// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: transport/provision (sektor warstwy wykonania Danaco Code).
// Odpowiedzialność: moduł zapewnia obecność Code CLI na świeżym celu wykonania przy otwarciu sesji.
//   Procedura wykrywa brak programu, dostarcza go przez strumień zakodowany w Base64, nadaje prawo
//   wykonania i weryfikuje działanie przez odczyt wersji. Procedura jest idempotentna: wykrycie
//   działającego programu kończy pracę bez dostarczania. Moduł nie przyjmuje twardych założeń o
//   infrastrukturze celu i korzysta wyłącznie z abstrakcji warstwy wykonania.
// Zależności: abstrakcja warstwy wykonania (transport/transport), procedura cytowania powłoki
//   (transport/ssh), konfiguracja prowisjonowania (config/targets) oraz moduły `node:fs/promises` i
//   `node:path` do odczytu lokalnego programu i składania ścieżek docelowych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readFile } from "node:fs/promises";
import { posix } from "node:path";
import { Buffer } from "node:buffer";
import { quotePosix } from "./ssh.ts";
import { providesBundledCodeCli, providesRemoteCredentialEnv } from "./transport.ts";
import type { ExecutionTransport } from "./transport.ts";
import type { ProvisionSettings } from "../config/targets.ts";

/**
 * Stan rozstrzygnięcia prowisjonowania. Wartość `present` oznacza, że Code CLI był już obecny na celu;
 * wartość `provisioned` oznacza, że program został dostarczony i zweryfikowany w trakcie wywołania;
 * wartość `bundled` oznacza, że cel dostarcza program we własnym zakresie, więc dostarczanie pominięto.
 */
type ProvisionStatus = "present" | "provisioned" | "bundled";

/**
 * Wynik prowisjonowania celu wykonania.
 *
 * Pole `status` zawiera stan rozstrzygnięcia. Pole `binaryPath` wskazuje ścieżkę programu na celu.
 * Pole `version` zawiera tekst wersji zwrócony przez program. Pole `missingPrograms` zawiera nazwy
 * programów zdalnych z listy dodatkowej, których nie wykryto na celu.
 */
interface ProvisionResult {
  status: ProvisionStatus;
  binaryPath: string;
  version: string;
  missingPrograms: string[];
}

/**
 * Zależności procedury prowisjonowania umożliwiające podmianę operacji w testach.
 *
 * Pole `readLocalBinary` odczytuje bajty lokalnego pliku programu; pominięcie powoduje odczyt z
 * lokalnego systemu plików. Pole `versionArgs` zawiera argumenty odczytu wersji; pominięcie powoduje
 * użycie argumentu `--version`.
 */
interface ProvisionDeps {
  readLocalBinary?: (path: string) => Promise<Uint8Array>;
  versionArgs?: string[];
}

/**
 * Błąd prowisjonowania celu wykonania. Pole `code` zawiera stabilny identyfikator przyczyny błędu.
 */
class ProvisionError extends Error {
  readonly code: string;
  constructor(code: string, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ProvisionError";
    this.code = code;
  }
}

/** Domyślne argumenty wywołania programu w celu odczytania jego wersji. */
const DEFAULT_VERSION_ARGS: readonly string[] = ["--version"];

async function defaultReadLocalBinary(path: string): Promise<Uint8Array> {
  return readFile(path);
}

/**
 * Sprawdza obecność programu na celu przez odczyt jego wersji.
 *
 * @param transport Abstrakcja wykonania kierująca pracę na cel.
 * @param binaryPath Ścieżka programu na celu.
 * @param versionArgs Argumenty odczytu wersji.
 * @param env Zmienne środowiskowe zdalnego procesu, na przykład poświadczenie dostarczone przez transport;
 *   pominięcie powoduje uruchomienie bez dodatkowych zmiennych.
 * @returns Tekst wersji, gdy program odpowiada kodem wyjścia zero, albo wartość `undefined`.
 */
async function probeVersion(
  transport: ExecutionTransport,
  binaryPath: string,
  versionArgs: string[],
  env?: Record<string, string>,
): Promise<string | undefined> {
  const outcome = await transport.spawn({ argv: [binaryPath, ...versionArgs], ...(env !== undefined ? { env } : {}) });
  return outcome.exitCode === 0 ? outcome.stdout.trim() : undefined;
}

/**
 * Ustala, które programy zdalne z listy dodatkowej są nieobecne na celu.
 *
 * @param transport Abstrakcja wykonania kierująca pracę na cel.
 * @param programs Lista nazw programów do sprawdzenia.
 * @returns Lista nazw programów, których nie wykryto na celu.
 */
async function missingPrograms(transport: ExecutionTransport, programs: string[]): Promise<string[]> {
  const missing: string[] = [];
  for (const program of programs) {
    const outcome = await transport.spawn({ argv: ["sh", "-c", "command -v " + quotePosix(program)] });
    if (outcome.exitCode !== 0) missing.push(program);
  }
  return missing;
}

/**
 * Zapewnia obecność Code CLI na celu wykonania.
 *
 * Gdy cel dostarcza Code CLI we własnym zakresie (na przykład środowisko chmurowe z wbudowanym
 * programem), procedura pomija dostarczanie, weryfikuje odczyt wersji pod ścieżką wskazaną przez cel i
 * zwraca stan `bundled`. W przeciwnym razie procedura sprawdza, czy program odpowiada na odczyt wersji
 * pod docelową ścieżką; obecny program kończy pracę bez zmian. Gdy programu brakuje, gdy prowisjonowanie jest włączone i wskazano
 * lokalne źródło programu, procedura tworzy katalog instalacji, przenosi program zakodowany w Base64,
 * nadaje prawo wykonania i weryfikuje działanie przez ponowny odczyt wersji. Gdy transport dostarcza
 * poświadczenie dla zdalnego procesu (środowisko chmurowe), odczyty wersji programu otrzymują je
 * wyłącznie w środowisku procesu; poświadczenie nie występuje w argumentach, w strumieniu przenoszonego
 * programu ani w wyniku prowisjonowania.
 *
 * @param transport Abstrakcja wykonania kierująca pracę na cel.
 * @param settings Konfiguracja prowisjonowania wyznaczająca katalog instalacji, nazwę programu,
 *   polecenie dekodujące oraz lokalne źródło programu.
 * @param deps Zależności testowe; pominięcie powoduje użycie operacji domyślnych.
 * @returns Wynik prowisjonowania ze stanem, ścieżką programu, wersją i listą brakujących programów.
 * @throws ProvisionError, gdy program jest nieobecny, a prowisjonowanie wyłączono, gdy brak źródła
 *   programu, gdy przeniesienie programu nie powiedzie się, gdy weryfikacja działania zawiedzie lub gdy
 *   cel deklaruje wbudowany program, który nie odpowiada na odczyt wersji.
 */
async function ensureEngine(
  transport: ExecutionTransport,
  settings: ProvisionSettings,
  deps: ProvisionDeps = {},
): Promise<ProvisionResult> {
  const versionArgs = deps.versionArgs ?? [...DEFAULT_VERSION_ARGS];
  const readLocalBinary = deps.readLocalBinary ?? defaultReadLocalBinary;
  const binaryPath = posix.join(settings.installDir, settings.binaryName);
  // Poświadczenie trafia do zdalnego procesu Code CLI wyłącznie w środowisku procesu; dostarczanie
  // programu (strumień Base64 na wejściu, chmod, mkdir) przebiega bez poświadczenia.
  const processEnv = providesRemoteCredentialEnv(transport) ? await transport.remoteCredentialEnv() : undefined;

  if (providesBundledCodeCli(transport)) {
    const bundledPath = await transport.bundledCodeCliPath();
    if (bundledPath !== undefined) {
      const bundledVersion = await probeVersion(transport, bundledPath, versionArgs, processEnv);
      if (bundledVersion === undefined)
        throw new ProvisionError("ERR_PROVISION_BUNDLED_UNAVAILABLE", "cel deklaruje wbudowany Code CLI, który nie odpowiada na odczyt wersji");
      return {
        status: "bundled",
        binaryPath: bundledPath,
        version: bundledVersion,
        missingPrograms: await missingPrograms(transport, settings.programs),
      };
    }
  }

  const existing = await probeVersion(transport, binaryPath, versionArgs, processEnv);
  if (existing !== undefined)
    return { status: "present", binaryPath, version: existing, missingPrograms: await missingPrograms(transport, settings.programs) };

  if (!settings.enable)
    throw new ProvisionError("ERR_PROVISION_DISABLED", "Code CLI nie jest obecny na celu, a prowisjonowanie jest wyłączone");
  if (settings.sourcePath === undefined)
    throw new ProvisionError("ERR_PROVISION_NO_SOURCE", "prowisjonowanie wymaga wskazania lokalnego źródła programu");

  const bytes = await readLocalBinary(settings.sourcePath);
  const encoded = Buffer.from(bytes).toString("base64");
  await transport.fs.mkdir(settings.installDir, { recursive: true });

  const writeScript = settings.decodeCommand + " > " + quotePosix(binaryPath);
  const write = await transport.spawn({ argv: ["sh", "-c", writeScript], stdin: encoded });
  if (write.exitCode !== 0)
    throw new ProvisionError("ERR_PROVISION_TRANSFER", "przeniesienie programu na cel nie powiodło się: " + write.stderr.trim());

  const chmod = await transport.spawn({ argv: ["chmod", "+x", binaryPath] });
  if (chmod.exitCode !== 0)
    throw new ProvisionError("ERR_PROVISION_CHMOD", "nadanie prawa wykonania nie powiodło się: " + chmod.stderr.trim());

  const verified = await probeVersion(transport, binaryPath, versionArgs, processEnv);
  if (verified === undefined)
    throw new ProvisionError("ERR_PROVISION_VERIFY", "weryfikacja działania programu na celu nie powiodła się");

  return { status: "provisioned", binaryPath, version: verified, missingPrograms: await missingPrograms(transport, settings.programs) };
}

export { ensureEngine, probeVersion, missingPrograms, ProvisionError, DEFAULT_VERSION_ARGS };
export type { ProvisionStatus, ProvisionResult, ProvisionDeps };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
