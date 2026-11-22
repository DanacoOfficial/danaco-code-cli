// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: ssh-session/host-engine (sektor pracy przez SSH Danaco Code CLI).
// Odpowiedzialność: moduł przygotowuje host do pracy przez SSH: rozpoznaje jego system i architekturę, sprawdza,
//   czy w katalogu użytkownika na hoście znajduje się Code CLI w tej samej wersji, a gdy go brak albo wersja się
//   różni, instaluje go bez uprawnień administratora. Źródłem instalacji jest własny plik wykonywalny, gdy cel
//   hosta jest ten sam, a w przeciwnym razie plik pobrany z punktu dystrybucji przez interfejs produktu.
//   Komponenty Code CLI na hoście instaluje sam Code CLI przy pierwszym uruchomieniu.
// Zależności: moduły ssh-session/connection, ssh-session/errors, components/distribution, components/target
//   oraz crypto/ed25519.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { basename } from "node:path";
import type { EnvSource } from "../config/env.ts";
import { normalizeBaseUrl, parsePublicKey, resolveDistribution, SIGNATURE_HEADER } from "../components/distribution.ts";
import type { FetchFunction } from "../components/distribution.ts";
import { isComponentTarget } from "../components/target.ts";
import type { ComponentTarget } from "../components/target.ts";
import { verifyEd25519 } from "../crypto/ed25519.ts";
import { quoteShell } from "./connection.ts";
import type { RemoteCommand, SshConnection } from "./connection.ts";
import { SshSessionError, unsupportedHostError } from "./errors.ts";

/** Interfejs opisuje rozpoznany host: system, architekturę, katalog domowy i cel pliku wykonywalnego. */
interface HostInfo {
  readonly system: string;
  readonly machine: string;
  readonly home: string;
  readonly target: ComponentTarget;
}

/** Interfejs opisuje źródło pliku wykonywalnego do zainstalowania na hoście. */
interface EngineSource {
  readonly origin: "copy" | "download";
  readonly size: number | undefined;
  readonly sha256: string | undefined;
  stream(): AsyncIterable<Uint8Array>;
}

/** Interfejs opisuje wynik przygotowania hosta: ścieżkę pliku na hoście i sposób, w jaki plik się tam znalazł. */
interface EngineStatus {
  readonly path: string;
  readonly state: "present" | "copied" | "downloaded";
}

/** Interfejs opisuje zależności przygotowania hosta, które testy podmieniają. */
interface EngineDeps {
  readonly version: string;
  readonly ownTarget: ComponentTarget | undefined;
  readonly ownExecutable: string | undefined;
  readonly env: EnvSource;
  readonly token: string | undefined;
  readonly fetcher?: FetchFunction | undefined;
  readonly publicKey?: string | undefined;
  readonly log?: ((line: string) => void) | undefined;
}

/** Interfejs opisuje środowisko procesów zdalnych: zmienne jawne i sekrety przekazywane przez standardowe wejście. */
interface RemoteEnvironment {
  readonly env: Readonly<Record<string, string>>;
  readonly secrets: Readonly<Record<string, string>>;
}

const MAXIMUM_VERSION_LINE = 200;

/**
 * Wyznacza cel pliku wykonywalnego dla systemu i architektury zwróconych przez polecenie `uname`.
 *
 * @param system Wynik polecenia `uname -s`.
 * @param machine Wynik polecenia `uname -m`.
 * @returns Cel w postaci `system-architektura` albo `undefined`, gdy para nie jest obsługiwana.
 */
function hostTargetOf(system: string, machine: string): ComponentTarget | undefined {
  const name = system.toLowerCase();
  const arch = /^(x86_64|amd64)$/i.test(machine) ? "x64" : /^(aarch64|arm64)$/i.test(machine) ? "arm64" : undefined;
  if (arch === undefined || (name !== "linux" && name !== "darwin")) return undefined;
  const candidate = `${name}-${arch}`;
  return isComponentTarget(candidate) ? candidate : undefined;
}

/**
 * Rozpoznaje system, architekturę i katalog domowy hosta poleceniem `uname`.
 *
 * @param connection Połączenie z hostem.
 * @returns Opis hosta wraz z celem pliku wykonywalnego.
 * @throws SshSessionError o kodzie `ERR_SSH_HOST_UNSUPPORTED`, gdy host nie odpowiada na `uname` albo ma nieobsługiwany system lub architekturę.
 */
async function probeHost(connection: SshConnection): Promise<HostInfo> {
  const outcome = await connection.run({ script: "uname -s && uname -m && printf '%s\\n' \"$HOME\"" });
  const lines = outcome.stdout.split("\n").map((line) => line.trim());
  const [system = "", machine = "", home = ""] = lines;
  if (outcome.exitCode !== 0 || system === "" || machine === "") throw unsupportedHostError(connection.host.label, "");
  const target = hostTargetOf(system, machine);
  if (target === undefined) throw unsupportedHostError(connection.host.label, `${system} ${machine}`);
  if (!home.startsWith("/")) throw unsupportedHostError(connection.host.label, `${system} ${machine}, bez katalogu domowego`);
  return { system, machine, home, target };
}

/**
 * Wyznacza ścieżkę pliku wykonywalnego Code CLI na hoście. Katalog zawiera numer wersji, więc sesje na różnych
 * wersjach nie zastępują sobie plików.
 *
 * @param home Katalog domowy użytkownika na hoście.
 * @param version Wersja Code CLI.
 * @returns Bezwzględna ścieżka pliku na hoście.
 */
function hostEnginePath(home: string, version: string): string {
  return `${home}/.danaco-code/ssh/${version}/danaco-code`;
}

/**
 * Sprawdza, czy plik na hoście jest wykonywalny i podaje wersję równą oczekiwanej.
 *
 * @param connection Połączenie z hostem.
 * @param path Ścieżka pliku na hoście.
 * @param version Oczekiwana wersja.
 * @param environment Środowisko procesu zdalnego; pierwsze uruchomienie instaluje komponenty i potrzebuje klucza dostępu.
 * @returns Stan pliku: `ok`, gdy wersja jest zgodna, `different`, gdy wersja jest inna, `absent`, gdy pliku brak, albo `broken` z wyjściem błędów.
 */
async function inspectHostEngine(
  connection: SshConnection,
  path: string,
  version: string,
  environment: RemoteEnvironment,
): Promise<{ state: "ok" | "different" | "absent" | "broken"; stderr: string }> {
  const quoted = quoteShell(path);
  const command: RemoteCommand = {
    script: `if [ ! -x ${quoted} ]; then exit 99; fi; exec ${quoted} --version`,
    env: environment.env,
    secretNames: Object.keys(environment.secrets),
    secrets: environment.secrets,
  };
  const outcome = await connection.run(command, undefined, 600_000);
  if (outcome.exitCode === 99) return { state: "absent", stderr: "" };
  const last = outcome.stdout.trim().split("\n").pop()?.trim().slice(0, MAXIMUM_VERSION_LINE) ?? "";
  if (outcome.exitCode !== 0) return { state: "broken", stderr: outcome.stderr };
  return { state: last === `Danaco Code ${version}` ? "ok" : "different", stderr: outcome.stderr };
}

/**
 * Pobiera z punktu dystrybucji plik wykonywalny Code CLI dla celu hosta.
 *
 * Wykaz pliku jest podpisany kluczem Ed25519 Danaco; podpis, cel i wersja są sprawdzane przed pobraniem pliku.
 *
 * @param target Cel hosta.
 * @param host Nazwa hosta użyta w komunikatach.
 * @param path Docelowa ścieżka pliku na hoście użyta w komunikacie o instalacji ręcznej.
 * @param deps Zależności przygotowania hosta.
 * @returns Źródło pliku ze strumieniem pobierania i sumą kontrolną z wykazu.
 * @throws SshSessionError o kodzie `ERR_SSH_INSTALL_PENDING`, gdy punkt dystrybucji nie jest skonfigurowany, albo `ERR_SSH_INSTALL_FAILED`, gdy pobranie się nie powiedzie.
 */
async function downloadEngineSource(target: ComponentTarget, host: string, path: string, deps: EngineDeps): Promise<EngineSource> {
  const config = resolveDistribution(deps.env, deps.publicKey);
  if (config.url === undefined || config.publicKey === undefined) {
    throw new SshSessionError(
      "ERR_SSH_INSTALL_PENDING",
      host,
      `Pobranie pliku Code CLI dla celu ${target} z punktu dystrybucji jest do dokończenia (brakuje: ${config.missing.join(", ")}). Zainstaluj Code CLI ręcznie na hoście „${host}”: skopiuj plik wykonywalny dla celu ${target} w wersji ${deps.version} do ${path} (na przykład poleceniem scp), nadaj mu prawa wykonywania poleceniem chmod 755 i uruchom sesję ponownie.`,
    );
  }
  if (deps.token === undefined) {
    throw new SshSessionError(
      "ERR_SSH_INSTALL_FAILED",
      host,
      `Punkt dystrybucji wymaga klucza dostępu konta Danaco, a na tym urządzeniu go nie ma. Zaloguj się albo ustaw zmienną DANACO_ACCESS_KEY, a następnie ponów próbę.`,
    );
  }
  const fetcher = deps.fetcher ?? fetch;
  const base = normalizeBaseUrl(config.url);
  const headers = { Authorization: `Bearer ${deps.token}` };
  const address = `${base}v1/code/engine/manifest?target=${encodeURIComponent(target)}&version=${encodeURIComponent(deps.version)}`;
  const fail = (message: string, cause?: unknown): SshSessionError =>
    new SshSessionError("ERR_SSH_INSTALL_FAILED", host, message, cause === undefined ? undefined : { cause });
  let response: Response;
  try {
    response = await fetcher(address, { headers, signal: AbortSignal.timeout(30_000) });
  } catch (cause) {
    throw fail(`Punkt dystrybucji Code CLI jest niedostępny (${base}): ${cause instanceof Error ? cause.message : String(cause)}`, cause);
  }
  if (!response.ok) throw fail(`Punkt dystrybucji Code CLI odpowiedział kodem ${response.status} dla wykazu pliku dla celu ${target}.`);
  const body = new Uint8Array(await response.arrayBuffer());
  const signature = (response.headers.get(SIGNATURE_HEADER) ?? "").trim();
  if (signature === "" || !verifyEd25519(parsePublicKey(config.publicKey), body, signature)) {
    throw fail("Podpis wykazu pliku Code CLI jest niezgodny z kluczem publicznym Danaco; wykaz odrzucono.");
  }
  const entry = JSON.parse(new TextDecoder().decode(body)) as Record<string, unknown>;
  const { id, size, sha256 } = entry;
  const valid = entry["format"] === 1 && entry["target"] === target && entry["version"] === deps.version;
  if (!valid || typeof id !== "string" || !/^[A-Za-z0-9._-]+$/.test(id) || typeof size !== "number" || typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256)) {
    throw fail("Wykaz pliku Code CLI ma niepoprawną strukturę albo dotyczy innego celu lub innej wersji.");
  }
  return {
    origin: "download",
    size,
    sha256,
    stream: () => downloadStream(`${base}v1/code/engine/files/${encodeURIComponent(id)}`, headers, fetcher, fail),
  };
}

/**
 * Zwraca strumień fragmentów pliku pobieranego z punktu dystrybucji.
 *
 * @param address Adres pliku.
 * @param headers Nagłówki żądania.
 * @param fetcher Funkcja pobierania.
 * @param fail Fabryka błędu instalacji.
 * @returns Strumień fragmentów pliku.
 */
async function* downloadStream(
  address: string,
  headers: Record<string, string>,
  fetcher: FetchFunction,
  fail: (message: string, cause?: unknown) => SshSessionError,
): AsyncGenerator<Uint8Array> {
  const response = await fetcher(address, { headers });
  if (!response.ok || response.body === null) throw fail(`Punkt dystrybucji Code CLI odpowiedział kodem ${response.status} dla pliku wykonywalnego.`);
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) yield chunk;
}

/**
 * Buduje źródło instalacji z własnego pliku wykonywalnego.
 *
 * @param path Ścieżka własnego pliku wykonywalnego.
 * @returns Źródło pliku bez sumy kontrolnej z wykazu; spójność pliku sprawdza instalator po stronie hosta.
 */
function copySource(path: string): EngineSource {
  const file = Bun.file(path);
  return { origin: "copy", size: file.size, sha256: undefined, stream: () => file.stream() as unknown as AsyncIterable<Uint8Array> };
}

/**
 * Przesyła plik na host do pliku tymczasowego, sprawdza jego rozmiar i sumę kontrolną, a potem zastępuje nim plik
 * docelowy jedną operacją zmiany nazwy.
 *
 * @param connection Połączenie z hostem.
 * @param path Docelowa ścieżka pliku na hoście.
 * @param source Źródło pliku.
 * @param log Odbiornik komunikatów o postępie.
 * @throws SshSessionError o kodzie `ERR_SSH_INSTALL_FAILED`, gdy przesłanie albo weryfikacja się nie powiedzie.
 */
async function uploadEngine(connection: SshConnection, path: string, source: EngineSource, log: ((line: string) => void) | undefined): Promise<void> {
  const host = connection.host.label;
  const part = `${path}.part-${crypto.randomUUID().slice(0, 8)}`;
  const directory = path.slice(0, path.lastIndexOf("/"));
  const hasher = new Bun.CryptoHasher("sha256");
  let sent = 0;
  async function* counted(): AsyncGenerator<Uint8Array> {
    for await (const chunk of source.stream()) {
      hasher.update(chunk);
      sent += chunk.byteLength;
      yield chunk;
    }
  }
  const cleanup = (): Promise<unknown> => connection.run({ script: `rm -f ${quoteShell(part)}` }).catch(() => undefined);
  log?.(`Instalacja Code CLI na hoście „${host}” w katalogu ${directory}${source.size === undefined ? "" : ` (${Math.ceil(source.size / 1_048_576)} MB)`}.`);
  const upload = await connection.run({ script: `set -e; mkdir -p ${quoteShell(directory)}; cat > ${quoteShell(part)}; wc -c < ${quoteShell(part)}` }, counted(), 1_800_000);
  const received = Number(upload.stdout.trim());
  const digest = hasher.digest("hex");
  const mismatch =
    upload.exitCode !== 0 || received !== sent || (source.size !== undefined && source.size !== sent) || (source.sha256 !== undefined && source.sha256 !== digest);
  if (mismatch) {
    await cleanup();
    throw new SshSessionError(
      "ERR_SSH_INSTALL_FAILED",
      host,
      `Przesłanie pliku Code CLI na host „${host}” nie powiodło się albo plik jest niespójny (wysłano ${sent} B, host odebrał ${Number.isFinite(received) ? received : "?"} B). ${upload.stderr.trim()}`.trim(),
    );
  }
  const quotedPart = quoteShell(part);
  const verify = [
    `if command -v sha256sum >/dev/null 2>&1; then echo ${quoteShell(`${digest}  ${part}`)} | sha256sum -c - >/dev/null || { rm -f ${quotedPart}; exit 1; };`,
    `elif command -v shasum >/dev/null 2>&1; then echo ${quoteShell(`${digest}  ${part}`)} | shasum -a 256 -c - >/dev/null || { rm -f ${quotedPart}; exit 1; }; fi;`,
  ].join(" ");
  const finalize = await connection.run({ script: `set -e; chmod 755 ${quotedPart}; ${verify} mv -f ${quotedPart} ${quoteShell(path)}` });
  if (finalize.exitCode !== 0) {
    await cleanup();
    throw new SshSessionError("ERR_SSH_INSTALL_FAILED", host, `Weryfikacja sumy kontrolnej pliku Code CLI na hoście „${host}” nie powiodła się. ${finalize.stderr.trim()}`.trim());
  }
}

/**
 * Zapewnia obecność Code CLI w tej samej wersji na hoście.
 *
 * Gdy plik w katalogu użytkownika na hoście podaje tę samą wersję, nic nie jest instalowane. W przeciwnym razie
 * plik jest przesyłany: z własnego pliku wykonywalnego, gdy cel hosta jest ten sam, a z punktu dystrybucji, gdy jest inny.
 *
 * @param connection Połączenie z hostem.
 * @param info Rozpoznany host.
 * @param deps Zależności przygotowania hosta.
 * @param environment Środowisko procesów zdalnych.
 * @returns Ścieżka pliku na hoście i stan instalacji.
 * @throws SshSessionError, gdy instalacja jest niemożliwa albo plik po instalacji nie podaje oczekiwanej wersji.
 */
async function ensureHostEngine(connection: SshConnection, info: HostInfo, deps: EngineDeps, environment: RemoteEnvironment): Promise<EngineStatus> {
  const host = connection.host.label;
  const path = hostEnginePath(info.home, deps.version);
  const before = await inspectHostEngine(connection, path, deps.version, environment);
  if (before.state === "ok") return { path, state: "present" };
  const sameTarget = deps.ownTarget !== undefined && deps.ownTarget === info.target && deps.ownExecutable !== undefined && basename(deps.ownExecutable) !== "bun";
  const source = sameTarget ? copySource(deps.ownExecutable ?? "") : await downloadEngineSource(info.target, host, path, deps);
  await uploadEngine(connection, path, source, deps.log);
  const after = await inspectHostEngine(connection, path, deps.version, environment);
  if (after.state !== "ok") {
    throw new SshSessionError(
      "ERR_SSH_INSTALL_FAILED",
      host,
      `Po instalacji plik Code CLI na hoście „${host}” nie podaje wersji ${deps.version}. ${after.stderr.trim()}`.trim(),
    );
  }
  return { path, state: source.origin === "copy" ? "copied" : "downloaded" };
}

export { hostTargetOf, hostEnginePath, probeHost, inspectHostEngine, ensureHostEngine, downloadEngineSource, copySource, uploadEngine };
export type { HostInfo, EngineSource, EngineStatus, EngineDeps, RemoteEnvironment };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
