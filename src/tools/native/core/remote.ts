// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: remote (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł kieruje wykonanie narzędzi natywnych na cel zdalny osiągany przez transport
//   wykonania. Wiąże wywołanie narzędzia z celem (katalog roboczy i katalog domowy celu), przekłada żądanie
//   uruchomienia procesu rdzenia na żądanie transportu z zachowaniem plików wyjścia sesji, ponawia próby
//   nawiązania połączenia, gdy łącze nie zostało jeszcze nawiązane, oraz składa kaskadę hostów pośrednich.
// Zależności: warstwa transportu wykonania (transport/transport, transport/local, transport/ssh), deskryptor
//   celu SSH (config/targets), kontrakt zegara, typy uruchomienia procesu z kontraktu, odbiorniki strumieni
//   z modułu procesów oraz magazyn plików sesji.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { posix } from "node:path";
import { LocalTransport } from "../../../transport/local.ts";
import { SshTransport } from "../../../transport/ssh.ts";
import type { ExecutionTransport, SpawnRequest as TransportRequest } from "../../../transport/transport.ts";
import type { SshTargetDescriptor } from "../../../config/targets.ts";
import type { Clock } from "./clock.ts";
import { ToolError } from "./contract.ts";
import type { SpawnOutcome, SpawnRequest, ToolContext } from "./contract.ts";
import { openSinks } from "./process.ts";
import type { SessionStore } from "./session.ts";
import type { CoreSettings } from "./settings.ts";

/**
 * Powiązanie wywołania narzędzia z celem wykonania.
 *
 * Pole `transport` zawiera transport celu. Pole `remote` jest prawdziwe, gdy cel nie jest hostem lokalnym.
 * Pole `cwd` zawiera katalog roboczy narzędzi na celu. Pole `home` zawiera katalog domowy konta na celu
 * zdalnym albo pusty napis dla celu lokalnego. Pole `label` zawiera czytelny opis celu do komunikatów.
 */
interface TargetBinding {
  readonly transport: ExecutionTransport;
  readonly remote: boolean;
  readonly cwd: string;
  readonly home: string;
  readonly label: string;
}

/** Zależności wykonania procesu na celu zdalnym: zadanie, magazyn plików wyjścia, zegar i ustawienia ponawiania. */
interface RemoteHost {
  store: SessionStore;
  clock: Clock;
  signal: AbortSignal;
  workId: string;
  sequence: number;
  cwd: string;
  settings: Pick<CoreSettings, "remoteReconnectAttempts" | "remoteReconnectDelayMs" | "remoteReconnectMaxDelayMs">;
  onExit?(exitCode: number | null, signal: string | null): void;
}

const DEFAULT_CAPTURE_CHARS = 100_000;
/** Kod wyjścia klienta SSH przy niepowodzeniu połączenia; zwraca go także polecenie zdalne, więc decyduje komunikat. */
const CONNECTION_FAILURE_EXIT = 255;
const PROBE_TIMEOUT_MS = 30_000;

/**
 * Komunikaty klienta SSH świadczące, że połączenie nie zostało nawiązane, więc polecenie zdalne nie ruszyło
 * i ponowienie próby nie powtórzy żadnego skutku ubocznego.
 */
const NOT_CONNECTED =
  /could not resolve hostname|connection refused|connection timed out|operation timed out|no route to host|network is unreachable|ssh_exchange_identification|kex_exchange_identification|connection closed by .* port \d+|temporary failure in name resolution/i;

/** Komunikaty o odmowie, których ponowienie nie zmieni: brak uprawnień i niezgodny klucz hosta. */
const REFUSED = /permission denied|host key verification failed|too many authentication failures|no matching (host key|cipher|key exchange)/i;

/** Komunikaty o utracie łącza w trakcie pracy polecenia zdalnego; takiego polecenia nie wolno ponawiać. */
const CONNECTION_LOST = /broken pipe|connection to .* closed|client_loop|connection reset|packet_write_wait|timeout, server .* not responding/i;

const homes = new WeakMap<ExecutionTransport, Promise<{ cwd: string; home: string }>>();
const localTransport = new LocalTransport();

/**
 * Zwraca transport hosta lokalnego współdzielony przez rdzeń.
 *
 * @returns Transport hosta lokalnego.
 */
function localTarget(): ExecutionTransport {
  return localTransport;
}

/**
 * Rozstrzyga, czy transport kieruje pracę poza host lokalny.
 *
 * @param transport Transport wykonania.
 * @returns Wartość prawdziwą, gdy cel jest zdalny.
 */
function isRemoteTransport(transport: ExecutionTransport): boolean {
  return transport.kind !== "local";
}

/**
 * Buduje czytelny opis celu wykonania do komunikatów i dziennika audytu.
 *
 * @param transport Transport wykonania.
 * @returns Opis w postaci `local`, `ssh konto@host:port` albo `cloud środowisko:identyfikator`.
 */
function describeTransport(transport: ExecutionTransport): string {
  const target = transport.descriptor;
  if (target.kind === "ssh") return "ssh " + (target.user === undefined ? "" : target.user + "@") + (target.host.includes(":") ? "[" + target.host + "]" : target.host) + ":" + String(target.port);
  if (target.kind === "cloud") return "cloud " + target.environment + (target.environmentId === undefined ? "" : ":" + target.environmentId);
  return "local";
}

function startFailure(transport: ExecutionTransport, reason: string): ToolError {
  return new ToolError("target_unreachable", "Cel wykonania jest niedostępny (" + describeTransport(transport) + "): " + reason + ".", "Sprawdź łączność, klucz i politykę klucza hosta; połączenie nawiązywane jest przy każdym wywołaniu.");
}

/** Zasady ponawiania połączenia: liczba prób, odstęp początkowy i górna granica odstępu oraz zegar odliczania. */
interface ReconnectPolicy {
  clock: Clock;
  settings: Pick<CoreSettings, "remoteReconnectAttempts" | "remoteReconnectDelayMs" | "remoteReconnectMaxDelayMs">;
}

function pause(clock: Clock, ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    let cancel: () => void = () => undefined;
    const done = (): void => {
      cancel();
      signal.removeEventListener("abort", done);
      resolve();
    };
    cancel = clock.setTimeout(done, ms, { unref: true });
    signal.addEventListener("abort", done, { once: true });
  });
}

/** Pierwszy niepusty wiersz komunikatu błędu klienta SSH. */
function reasonOf(stderr: string): string {
  return stderr.split("\n").map((line) => line.trim()).find((line) => line !== "") ?? "brak komunikatu";
}

/**
 * Uruchamia proces przez transport i ponawia próbę, dopóki łącze nie zostało nawiązane. Odmowa uwierzytelnienia
 * i niezgodny klucz hosta kończą próby od razu, a polecenie, które zdążyło ruszyć, nie jest ponawiane.
 */
async function spawnReconnecting(transport: ExecutionTransport, call: TransportRequest, policy: ReconnectPolicy, signal: AbortSignal): Promise<Awaited<ReturnType<ExecutionTransport["spawn"]>>> {
  for (let attempt = 0; ; attempt += 1) {
    const outcome = await transport.spawn(call);
    const failed = outcome.exitCode === CONNECTION_FAILURE_EXIT && !outcome.timedOut && !signal.aborted;
    if (!failed || !NOT_CONNECTED.test(outcome.stderr) || REFUSED.test(outcome.stderr)) return outcome;
    if (attempt >= policy.settings.remoteReconnectAttempts) throw startFailure(transport, reasonOf(outcome.stderr) + "; podjęto prób: " + String(attempt + 1));
    await pause(policy.clock, Math.min(policy.settings.remoteReconnectDelayMs * 2 ** attempt, policy.settings.remoteReconnectMaxDelayMs), signal);
  }
}

async function probeTarget(transport: ExecutionTransport, policy: ReconnectPolicy | null): Promise<{ cwd: string; home: string }> {
  const call: TransportRequest = { argv: ["sh", "-c", 'printf "%s" "$HOME"'], timeoutMs: PROBE_TIMEOUT_MS };
  const outcome = policy === null ? await transport.spawn(call) : await spawnReconnecting(transport, call, policy, new AbortController().signal);
  if (outcome.exitCode !== 0) throw startFailure(transport, reasonOf(outcome.stderr));
  const home = outcome.stdout.trim();
  const configured = transport.descriptor.kind === "ssh" ? transport.descriptor.remoteCwd : undefined;
  const cwd = configured !== undefined && configured !== "" ? posix.resolve(home === "" ? "/" : home, configured) : home === "" ? "/" : home;
  return { cwd, home: home === "" ? "/" : home };
}

/**
 * Wiąże wywołanie narzędzia z celem. Dla celu lokalnego powiązanie zachowuje katalog roboczy sesji. Dla celu
 * zdalnego ustala katalog roboczy i katalog domowy na celu jednym krótkim procesem; wynik jest pamiętany
 * dla transportu, a nieudane sondowanie nie jest zapamiętywane.
 *
 * @param transport Transport wykonania bieżącego celu.
 * @param localCwd Katalog roboczy sesji na hoście lokalnym.
 * @param policy Zasady ponawiania połączenia przy sondowaniu celu zdalnego; pominięcie wyłącza ponawianie.
 * @returns Powiązanie wywołania z celem.
 * @throws ToolError klasy `target_unreachable`, gdy celu zdalnego nie da się odczytać.
 */
async function bindTarget(transport: ExecutionTransport, localCwd: string, policy: ReconnectPolicy | null = null): Promise<TargetBinding> {
  if (!isRemoteTransport(transport)) return { transport, remote: false, cwd: localCwd, home: "", label: "local" };
  let pending = homes.get(transport);
  if (pending === undefined) {
    pending = probeTarget(transport, policy);
    homes.set(transport, pending);
    pending.catch(() => homes.delete(transport));
  }
  const place = await pending;
  return { transport, remote: true, cwd: place.cwd, home: place.home, label: describeTransport(transport) };
}

/**
 * Prosi o zgodę na odczyt z celu zdalnego. Odczyt z hosta zewnętrznego przechodzi przez kontrolę uprawnień, która
 * klasyfikuje go jako działanie sieciowe z hostem celu; na hoście lokalnym funkcja niczego nie robi.
 *
 * @param context Kontekst wywołania narzędzia.
 * @param input Wejście wywołania narzędzia przekazywane kontroli uprawnień.
 * @throws ToolError klasy `permission_denied`, gdy kontrola uprawnień nie udzieliła zgody.
 */
async function authorizeRemoteRead(context: ToolContext, input: Record<string, unknown>): Promise<void> {
  if (!isRemoteTransport(context.transport)) return;
  const decision = await context.permission({ tool: context.call.tool, sideEffects: "read", input, target: describeTransport(context.transport) });
  if (decision.behavior !== "allow") throw new ToolError("permission_denied", "Brak zgody na odczyt z celu zdalnego" + (decision.reason === undefined ? "." : ": " + decision.reason + "."));
}

/**
 * Składa kaskadę transportów SSH: kolejne ogniwa są osiągane z poprzedniego hosta, a ostatni element jest
 * celem wykonania. Klucze i znane hosty kolejnych ogniw muszą istnieć na hoście poprzedzającym.
 *
 * @param hops Deskryptory ogniw w kolejności od najbliższego hosta pośredniego do celu.
 * @param options Opcjonalny transport pierwszego klienta SSH i nazwa programu klienta SSH.
 * @returns Transport celu końcowego kaskady.
 * @throws ToolError klasy `invalid_argument`, gdy wykaz ogniw jest pusty.
 */
function cascadeTransport(hops: readonly SshTargetDescriptor[], options: { host?: ExecutionTransport; sshProgram?: string } = {}): ExecutionTransport {
  if (hops.length === 0) throw new ToolError("invalid_argument", "Kaskada wymaga co najmniej jednego ogniwa SSH.");
  let host: ExecutionTransport = options.host ?? localTransport;
  for (const target of hops) host = new SshTransport({ target, host, ...(options.sshProgram === undefined ? {} : { sshProgram: options.sshProgram }) });
  return host;
}

function envOf(request: SpawnRequest): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(request.env ?? {})) if (value !== undefined) env[name] = value;
  return env;
}

function anySignal(signals: readonly (AbortSignal | undefined)[]): AbortSignal {
  return AbortSignal.any(signals.filter((signal): signal is AbortSignal => signal !== undefined));
}

/**
 * Uruchamia proces na celu zdalnym. Wyjście trafia do plików sesji jak przy procesie lokalnym. Gdy łącze
 * nie zostało nawiązane, próba jest ponawiana z narastającym odstępem; utrata łącza w trakcie pracy polecenia
 * nie jest ponawiana, bo polecenie mogło wywołać skutki uboczne. Zatrzymanie zadania i limit czasu kończą
 * proces klienta, a środowisko procesu pochodzi wyłącznie z żądania, bez zmiennych hosta lokalnego.
 *
 * @param transport Transport celu zdalnego.
 * @param request Żądanie uruchomienia procesu rdzenia.
 * @param host Zadanie, magazyn plików wyjścia, zegar i ustawienia ponawiania.
 * @returns Wynik procesu z plikami wyjścia sesji.
 * @throws ToolError klasy `invalid_argument` dla pustego programu, `stopped` dla zadania zatrzymanego przed
 *   startem oraz `target_unreachable`, gdy po wszystkich próbach łącze nie zostało nawiązane.
 */
async function remoteSpawn(transport: ExecutionTransport, request: SpawnRequest, host: RemoteHost): Promise<SpawnOutcome> {
  const program = request.argv[0];
  if (program === undefined || program === "") throw new ToolError("invalid_argument", "argv: wymagany program");
  if (host.signal.aborted || request.signal?.aborted === true) throw new ToolError("stopped", "Zadanie zostało zatrzymane przed uruchomieniem procesu.");
  const sinks = openSinks({ captureChars: request.captureChars ?? DEFAULT_CAPTURE_CHARS }, host);
  const signal = anySignal([host.signal, request.signal]);
  const lines = { seen: 0 };
  const live: TransportRequest["onLine"] =
    request.onLine === undefined
      ? undefined
      : (stream, line) => {
          lines.seen += 1;
          request.onLine?.(stream, line);
        };
  const call: TransportRequest = {
    argv: request.argv,
    cwd: request.cwd ?? host.cwd,
    env: envOf(request),
    signal,
    ...(request.stdin === undefined ? {} : { stdin: request.stdin }),
    ...(request.timeoutMs === undefined ? {} : { timeoutMs: request.timeoutMs }),
    ...(live === undefined ? {} : { onLine: live }),
  };
  request.onStart?.({ pid: 0, write: () => false, end: () => undefined });
  const started = host.clock.monotonicNow();
  try {
    const outcome = await spawnReconnecting(transport, call, host, signal);
    const lost = outcome.exitCode === CONNECTION_FAILURE_EXIT && !outcome.timedOut && !signal.aborted && CONNECTION_LOST.test(outcome.stderr);
    const note = lost ? "\n[utracono łącze z celem w trakcie pracy polecenia; polecenia nie ponowiono, bo mogło wywołać skutki uboczne]\n" : "";
    sinks.stdout.write(Buffer.from(outcome.stdout));
    sinks.stderr.write(Buffer.from(outcome.stderr + note));
    if (request.onLine !== undefined && lines.seen === 0) replay(request.onLine, outcome.stdout, outcome.stderr + note);
    host.onExit?.(outcome.exitCode, outcome.signal);
    return {
      pid: 0,
      exitCode: outcome.exitCode,
      signal: outcome.signal,
      timedOut: outcome.timedOut,
      stopped: signal.aborted && !outcome.timedOut,
      stdout: sinks.stdout.text,
      stderr: sinks.stderr.text,
      stdoutPath: sinks.stdout.path,
      stderrPath: sinks.stderr.path,
      stdoutChars: sinks.stdout.chars,
      stderrChars: sinks.stderr.chars,
      durationMs: outcome.durationMs > 0 ? outcome.durationMs : host.clock.monotonicNow() - started,
      isolated: false,
    };
  } finally {
    sinks.stdout.close();
    sinks.stderr.close();
  }
}

/** Przekazuje odbiornikowi wiersze wyjścia, gdy transport nie dostarczył ich w trakcie pracy procesu. */
function replay(onLine: NonNullable<SpawnRequest["onLine"]>, stdout: string, stderr: string): void {
  for (const [stream, text] of [["stdout", stdout], ["stderr", stderr]] as const) {
    if (text === "") continue;
    const rows = text.split("\n");
    if (rows[rows.length - 1] === "") rows.pop();
    for (const row of rows) onLine(stream, row);
  }
}

export { CONNECTION_FAILURE_EXIT, authorizeRemoteRead, bindTarget, cascadeTransport, describeTransport, isRemoteTransport, localTarget, remoteSpawn };
export type { ReconnectPolicy, RemoteHost, TargetBinding };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
