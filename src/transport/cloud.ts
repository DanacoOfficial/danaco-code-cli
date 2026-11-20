// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: transport/cloud (sektor warstwy wykonania Danaco Code).
// Odpowiedzialność: moduł realizuje jednolitą abstrakcję wykonania pracy w środowisku chmurowym
//   Danaco osiąganym przez bramę Danaco. Transport otwiera sesję środowiska, uruchamia procesy ze
//   strumieniowaniem wyjścia i kodem wyjścia, przesyła pliki w obu kierunkach oraz zamyka sesję,
//   posługując się protokołem opisanym w module transport/cloud-protocol. Adres bramy pochodzi z
//   konfiguracji DANACO_API_GATEWAY_URL, a uwierzytelnienie następuje wyłącznie kluczem dostępu konta Danaco
//   wysyłanym w nagłówku Authorization: Bearer; poświadczenia dostawcy modelu nie są rozpatrywane.
//   Klucz nigdy nie trafia do komunikatów błędów ani do wyjścia procesów.
// Zależności: definicje typów i błędów warstwy wykonania (transport/transport), protokół chmury
//   (transport/cloud-protocol), operacje plikowe powłoki POSIX (transport/ssh), konfiguracja sektora
//   SDK (sdk/keys, sdk/gateway), klucz dostępu konta (auth/user-credential), typ źródła zmiennych
//   środowiskowych (config/env) oraz deskryptor celu chmury (config/targets).
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { Buffer } from "node:buffer";
import { TransportError } from "./transport.ts";
import { createPosixFs } from "./ssh.ts";
import {
  CLOUD_EXCHANGE_PATH,
  CLOUD_FRAME_MEDIA_TYPE,
  parseCloudFrame,
  parseExecResult,
  parseGetResult,
  parseSessionResult,
} from "./cloud-protocol.ts";
import { baseUrlFor } from "../sdk/gateway.ts";
import { gatewayAccessError } from "../sdk/gateway-access.ts";
import { inheritAccessKey } from "../auth/access-key-inherit.ts";
import type { ApiError } from "../sdk/errors.ts";
import { readSectorKeys } from "../sdk/keys.ts";
import { resolveUserCredential } from "../auth/user-credential.ts";
import type {
  BundledCodeCliSource,
  ExecutionTransport,
  OutputStream,
  RemoteCredentialSource,
  SpawnOutcome,
  SpawnRequest,
  TransportFs,
} from "./transport.ts";
import type { CloudEndFrame, CloudRequest, CloudSessionResult } from "./cloud-protocol.ts";
import type { SectorKeys } from "../sdk/keys.ts";
import type { DanacoUserCredential, UserCredentialDeps } from "../auth/user-credential.ts";
import type { EnvSource } from "../config/env.ts";
import type { CloudTargetDescriptor } from "../config/targets.ts";

/**
 * Funkcja wykonująca żądanie HTTP. Domyślnie transport używa globalnej funkcji `fetch`; testy i
 * wywołujący mogą dostarczyć własną implementację.
 */
type CloudFetch = (input: string, init: RequestInit) => Promise<Response>;

/**
 * Opcje budowy transportu środowiska chmurowego.
 *
 * Pole `target` zawiera deskryptor celu chmury. Pole `env` zawiera źródło zmiennych środowiskowych,
 * z którego wynikają adres bramy i uwierzytelnienie; pominięcie powoduje użycie `process.env`. Pole
 * `fetch` zawiera funkcję wykonującą żądania HTTP; pominięcie powoduje użycie globalnej funkcji `fetch`.
 * Pole `credentialDeps` dostarcza zależności wyboru źródła klucza dostępu (katalog domowy i odczyt
 * pliku); pominięcie powoduje użycie wartości domyślnych.
 */
interface CloudTransportOptions {
  target: CloudTargetDescriptor;
  env?: EnvSource;
  fetch?: CloudFetch;
  credentialDeps?: Omit<UserCredentialDeps, "env">;
}

/**
 * Opcje przesyłu pliku. Pole `signal` pozwala przerwać operację sygnałem zewnętrznym.
 */
interface CloudFileOptions {
  signal?: AbortSignal;
}

/**
 * Kod błędu sygnalizujący brak adresu bramy w konfiguracji.
 */
const GATEWAY_URL_NOT_CONFIGURED = "GATEWAY_URL_NOT_CONFIGURED";

/**
 * Zapas czasu w milisekundach, który klient dodaje do limitu procesu przed własnym przerwaniem
 * połączenia, aby rozstrzygnięcie o przekroczeniu limitu należało do bramy.
 */
const CLIENT_TIMEOUT_GRACE_MS = 2000;

const CLIENT_NAME = "danaco-code";
const SHELL_PROGRAM = "sh";
const ACCOUNT_REFUSAL_STATUSES: ReadonlySet<number> = new Set([401, 402, 403]);
const ABORTED_CODE = "ERR_TRANSPORT_CLOUD_ABORTED";

/**
 * Wewnętrzny sygnał przerwania wymiany przez sygnał zewnętrzny albo limit czasu klienta.
 */
class ExchangeAborted extends Error {
  constructor() {
    super("wymiana z bramą została przerwana");
    this.name = "ExchangeAborted";
  }
}

/**
 * Wewnętrzne wywołania zwrotne wymiany: odbiór fragmentów wyjścia procesu.
 */
interface ExchangeHandlers {
  signal?: AbortSignal | undefined;
  onOutput?: ((stream: OutputStream, text: string) => void) | undefined;
}

/**
 * Łączy opcjonalny sygnał zewnętrzny z opcjonalnym sygnałem limitu czasu w jeden sygnał przerwania.
 *
 * @param signals Sygnały do połączenia; wartości `undefined` są pomijane.
 * @returns Sygnał połączony albo wartość `undefined`, gdy nie podano żadnego sygnału.
 */
function mergeSignals(...signals: Array<AbortSignal | undefined>): AbortSignal | undefined {
  const present = signals.filter((signal): signal is AbortSignal => signal !== undefined);
  if (present.length === 0) return undefined;
  return present.length === 1 ? present[0] : AbortSignal.any(present);
}

/**
 * Transport wykonania pracy w środowisku chmurowym Danaco osiąganym przez bramę. Sesja środowiska jest
 * otwierana przy pierwszej operacji i utrzymywana do wywołania metody `close`.
 */
class CloudTransport implements ExecutionTransport, BundledCodeCliSource, RemoteCredentialSource {
  readonly kind = "cloud" as const;
  readonly descriptor: CloudTargetDescriptor;
  readonly fs: TransportFs;
  readonly #env: EnvSource;
  readonly #fetch: CloudFetch | undefined;
  #keys: SectorKeys | undefined;
  readonly #credentialDeps: Omit<UserCredentialDeps, "env">;
  #credential: DanacoUserCredential | null | undefined;
  #session: Promise<CloudSessionResult> | undefined;
  #secrets: string[] = [];
  #closed = false;

  /**
   * Tworzy transport dla zadanego celu chmury. Konstruktor nie nawiązuje połączenia; adres bramy i
   * uwierzytelnienie są rozstrzygane przy pierwszej operacji.
   *
   * @param options Opcje budowy transportu obejmujące deskryptor celu, źródło zmiennych środowiskowych
   *   oraz funkcję wykonującą żądania HTTP.
   */
  constructor(options: CloudTransportOptions) {
    this.descriptor = options.target;
    this.#env = options.env ?? process.env;
    this.#fetch = options.fetch;
    this.#credentialDeps = options.credentialDeps ?? {};
    const posix = createPosixFs((command, runOptions) =>
      this.spawn({
        argv: [SHELL_PROGRAM, "-c", command],
        ...(runOptions?.stdin !== undefined ? { stdin: runOptions.stdin } : {}),
        ...(runOptions?.timeoutMs !== undefined ? { timeoutMs: runOptions.timeoutMs } : {}),
        ...(runOptions?.signal !== undefined ? { signal: runOptions.signal } : {}),
        ...(runOptions?.onLine !== undefined ? { onLine: runOptions.onLine } : {}),
      }),
    );
    this.fs = {
      ...posix,
      readFile: async (path: string): Promise<string> => Buffer.from(await this.getFile(path)).toString("utf8"),
      writeFile: (path: string, content: string): Promise<void> => this.putFile(path, Buffer.from(content, "utf8")),
    };
  }

  /**
   * Maskuje poświadczenia użyte w żądaniach, aby nie trafiły do komunikatów błędów ani do wyjścia.
   */
  #mask(text: string): string {
    let result = text;
    for (const secret of this.#secrets) if (secret !== "") result = result.replaceAll(secret, "[MASKED: token]");
    return result;
  }

  #keysFor(): SectorKeys {
    this.#keys ??= readSectorKeys(this.#env);
    return this.#keys;
  }

  /**
   * Ustala adres bramy. Adres musi być wskazany jawnie w konfiguracji; brak adresu nie jest zastępowany
   * wartością domyślną.
   */
  #gatewayUrl(): string {
    const keys = this.#keysFor();
    const explicit = this.#env["DANACO_API_GATEWAY_URL"];
    const configured = (explicit !== undefined && explicit.trim() !== "") || keys.apiUrl !== undefined;
    if (!configured)
      throw new TransportError(
        GATEWAY_URL_NOT_CONFIGURED,
        "brak adresu bramy Danaco: ustaw zmienną DANACO_API_GATEWAY_URL albo DANACO_AUTH_API_URL",
      );
    return baseUrlFor(keys).replace(/\/+$/, "");
  }

  /**
   * Ustala klucz dostępu konta Danaco, jedyne poświadczenie transportu wobec bramy. Źródła klucza
   * (zmienna DANACO_ACCESS_KEY, plik DANACO_ACCESS_KEY_FILE, magazyn kluczy) rozstrzyga moduł
   * user-credential. Poświadczenia dostawcy modelu nie są rozpatrywane. Klucz jest rejestrowany do
   * maskowania w komunikatach i w wyjściu procesów.
   *
   * @throws TransportError, gdy żadne źródło nie zawiera klucza dostępu konta Danaco.
   */
  async #accessKey(): Promise<string> {
    if (this.#credential === undefined)
      this.#credential = await resolveUserCredential(this.#keysFor(), { ...this.#credentialDeps, env: this.#env });
    if (this.#credential === null)
      throw new TransportError(
        "ERR_TRANSPORT_CLOUD_AUTH_MISSING",
        "brak klucza dostępu konta Danaco: ustaw zmienną DANACO_ACCESS_KEY, DANACO_ACCESS_KEY_FILE albo zapisz klucz w magazynie kluczy",
      );
    const key = await this.#credential.getToken();
    if (!this.#secrets.includes(key)) this.#secrets.push(key);
    return key;
  }

  /**
   * Buduje wartość nagłówka `Authorization` typu Bearer z kluczem dostępu konta Danaco. Klucz jest
   * wysyłany do bramy wyłącznie w tym nagłówku.
   */
  async #authorization(): Promise<string> {
    return "Bearer " + (await this.#accessKey());
  }

  /**
   * Zamienia odmowę bramy dotyczącą konta (401, 402, 403) na jawny błąd tej samej hierarchii, której
   * używa ścieżka sesji użytkownika w sektorze SDK: 401 oznacza klucz nieznany albo unieważniony
   * (AuthenticationError), 402 wyczerpany limit konta (ApiError ze statusem 402), a 403 zablokowane
   * konto albo brak uprawnienia (PermissionDeniedError). Powód podany przez bramę trafia do komunikatu
   * po zamaskowaniu klucza. Odmowa nie jest ponawiana.
   */
  async #accountRefusal(response: Response): Promise<ApiError> {
    const text = this.#mask(await response.text().catch(() => ""));
    let body: unknown = text === "" ? undefined : text;
    try {
      if (text !== "") body = JSON.parse(text);
    } catch {
      body = text;
    }
    return gatewayAccessError(response.status, body, response.headers);
  }

  /**
   * Wykonuje jedną wymianę protokołu: wysyła żądanie, odbiera strumień ramek i zwraca ramkę końcową.
   * Ramki wyjścia są przekazywane do odbiorcy na bieżąco.
   *
   * @throws ExchangeAborted, gdy wymianę przerwano sygnałem.
   * @throws AuthenticationError, ApiError ze statusem 402 albo PermissionDeniedError, gdy brama odmawia
   *   dostępu konta odpowiedzią 401, 402 albo 403.
   * @throws TransportError, gdy brama jest nieosiągalna, odpowiada innym statusem błędu albo odpowiada
   *   niezgodnie z protokołem.
   */
  async #exchange(request: CloudRequest, handlers: ExchangeHandlers = {}): Promise<CloudEndFrame> {
    const url = this.#gatewayUrl() + CLOUD_EXCHANGE_PATH;
    const authorization = await this.#authorization();
    const keys = this.#keysFor();
    const doFetch: CloudFetch = this.#fetch ?? ((input, init) => fetch(input, init));
    const signal = handlers.signal;
    let response: Response;
    try {
      response = await doFetch(url, {
        method: "POST",
        headers: {
          accept: CLOUD_FRAME_MEDIA_TYPE,
          "content-type": "application/json",
          "user-agent": keys.requestAgent,
          authorization,
        },
        body: JSON.stringify(request),
        ...(signal !== undefined ? { signal } : {}),
      });
    } catch (cause) {
      if (signal?.aborted === true) throw new ExchangeAborted();
      throw new TransportError("ERR_TRANSPORT_CLOUD_CONNECT", this.#mask("połączenie z bramą Danaco nie powiodło się: " + String(cause)), { cause });
    }
    if (ACCOUNT_REFUSAL_STATUSES.has(response.status)) throw await this.#accountRefusal(response);
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new TransportError(
        "ERR_TRANSPORT_CLOUD_HTTP",
        this.#mask("brama Danaco odpowiedziała statusem " + response.status + (body === "" ? "" : ": " + body.slice(0, 500))),
      );
    }
    if (response.body === null) throw new TransportError("ERR_TRANSPORT_CLOUD_PROTOCOL", "odpowiedź bramy Danaco nie zawiera strumienia ramek");
    return this.#readFrames(response.body, handlers);
  }

  async #readFrames(body: ReadableStream<Uint8Array>, handlers: ExchangeHandlers): Promise<CloudEndFrame> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const consume = (line: string): CloudEndFrame | undefined => {
      if (line.trim() === "") return undefined;
      let value: unknown;
      try {
        value = JSON.parse(line);
      } catch (cause) {
        throw new TransportError("ERR_TRANSPORT_CLOUD_PROTOCOL", "ramka odpowiedzi bramy nie jest poprawnym obiektem JSON", { cause });
      }
      const frame = parseCloudFrame(value);
      if (frame === undefined) throw new TransportError("ERR_TRANSPORT_CLOUD_PROTOCOL", "ramka odpowiedzi bramy ma niepoprawny kształt");
      if (frame.typ === "wyjscie") handlers.onOutput?.(frame.strumien, frame.tekst);
      if (frame.typ === "koniec") return frame;
      return undefined;
    };
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let index = buffer.indexOf("\n");
        while (index >= 0) {
          const end = consume(buffer.slice(0, index));
          buffer = buffer.slice(index + 1);
          if (end !== undefined) return end;
          index = buffer.indexOf("\n");
        }
      }
      buffer += decoder.decode();
      const last = consume(buffer);
      if (last !== undefined) return last;
    } catch (error) {
      if (handlers.signal?.aborted === true) throw new ExchangeAborted();
      if (error instanceof TransportError) throw error;
      throw new TransportError("ERR_TRANSPORT_CLOUD_CONNECT", this.#mask("strumień odpowiedzi bramy Danaco został przerwany: " + String(error)), {
        cause: error,
      });
    } finally {
      await reader.cancel().catch(() => undefined);
    }
    throw new TransportError("ERR_TRANSPORT_CLOUD_PROTOCOL", "strumień odpowiedzi bramy zakończył się bez ramki końcowej");
  }

  /**
   * Zamienia nieudaną ramkę końcową na błąd transportu z zamaskowanym komunikatem bramy.
   */
  #refusal(frame: CloudEndFrame, action: string): TransportError {
    const reason = frame.blad === undefined || frame.blad === "" ? "bez podania powodu" : frame.blad;
    const code = frame.kod === undefined ? "" : " [" + frame.kod + "]";
    return new TransportError("ERR_TRANSPORT_CLOUD_REFUSED", this.#mask(action + " odrzucone przez bramę Danaco" + code + ": " + reason));
  }

  #assertOpen(): void {
    if (this.#closed) throw new TransportError("ERR_TRANSPORT_CLOUD_CLOSED", "transport środowiska chmurowego został zamknięty");
  }

  /**
   * Otwiera sesję środowiska przy pierwszym użyciu i zwraca ją przy kolejnych.
   */
  #ensureSession(signal?: AbortSignal): Promise<CloudSessionResult> {
    this.#assertOpen();
    if (this.#session !== undefined) return this.#session;
    const target = this.descriptor;
    const request: CloudRequest = {
      op: "sesja",
      strefa: target.environment,
      ...(target.environmentId !== undefined ? { srodowisko: target.environmentId } : {}),
      ...(target.profile !== undefined ? { profil: target.profile } : {}),
      klient: CLIENT_NAME,
      wersja: this.#keysFor().packageVersion,
    };
    const pending = this.#exchange(request, { signal }).then(
      (frame) => {
        if (!frame.ok) throw this.#refusal(frame, "otwarcie sesji środowiska");
        const result = parseSessionResult(frame.wynik);
        if (result === undefined) throw new TransportError("ERR_TRANSPORT_CLOUD_PROTOCOL", "wynik otwarcia sesji ma niepoprawny kształt");
        return result;
      },
      (error: unknown) => {
        this.#session = undefined;
        if (error instanceof ExchangeAborted) throw new TransportError(ABORTED_CODE, "otwarcie sesji środowiska przerwano");
        throw error;
      },
    );
    this.#session = pending;
    return pending;
  }

  /**
   * Zwraca ścieżkę programu Code CLI wbudowanego w środowisko albo wartość `undefined`, gdy środowisko
   * nie dostarcza programu. Metoda otwiera sesję środowiska, jeżeli nie została jeszcze otwarta.
   *
   * @returns Ścieżka programu w środowisku albo wartość `undefined`.
   * @throws TransportError, gdy brama jest nieosiągalna, odrzuca uwierzytelnienie albo odpowiada
   *   niezgodnie z protokołem.
   */
  async bundledCodeCliPath(): Promise<string | undefined> {
    const session = await this.#ensureSession();
    return session.wbudowany ?? undefined;
  }

  /**
   * Zwraca zmienne środowiskowe, którymi zdalny proces Code CLI otrzymuje klucz dostępu konta Danaco
   * (`DANACO_ACCESS_KEY`) oraz adres bramy (`DANACO_API_GATEWAY_URL`). Wartości mają trafić wyłącznie do
   * pola `env` żądania uruchomienia procesu: transport odrzuca żądanie, którego argumenty zawierają klucz,
   * a wyjście procesu i komunikaty błędów są maskowane.
   *
   * @returns Mapa zmiennych środowiskowych zdalnego procesu.
   * @throws TransportError, gdy brakuje klucza dostępu konta albo adresu bramy.
   */
  async remoteCredentialEnv(): Promise<Record<string, string>> {
    const url = this.#gatewayUrl();
    return { DANACO_ACCESS_KEY: await this.#accessKey(), DANACO_API_GATEWAY_URL: url };
  }

  /**
   * Uruchamia proces w środowisku chmurowym i strumieniuje jego wyjście. Przerwanie sygnałem albo
   * przekroczenie limitu czasu kończy proces, a metoda zwraca wynik z sygnałem `SIGTERM` oraz
   * dotychczas odebranym wyjściem.
   *
   * @param request Żądanie uruchomienia procesu; katalog roboczy i zmienne środowiskowe odnoszą się do
   *   środowiska chmurowego.
   * @returns Wynik wykonania procesu z kodem wyjścia zwróconym przez środowisko.
   * @throws TransportError, gdy lista argumentów jest pusta, brakuje adresu bramy albo poświadczeń, brama
   *   odrzuca uwierzytelnienie lub żądanie albo odpowiada niezgodnie z protokołem.
   */
  async spawn(request: SpawnRequest): Promise<SpawnOutcome> {
    if (request.argv[0] === undefined)
      throw new TransportError("ERR_TRANSPORT_EMPTY_ARGV", "żądanie uruchomienia procesu nie zawiera programu");
    if (request.argv.some((argument) => this.#secrets.some((secret) => secret !== "" && argument.includes(secret))))
      throw new TransportError(
        "ERR_TRANSPORT_CLOUD_SECRET_IN_ARGV",
        "argumenty procesu zawierają klucz dostępu konta Danaco; klucz wolno przekazać wyłącznie w środowisku procesu",
      );
    const started = Date.now();
    const timeout = request.timeoutMs !== undefined ? AbortSignal.timeout(request.timeoutMs + CLIENT_TIMEOUT_GRACE_MS) : undefined;
    const signal = mergeSignals(timeout, request.signal);
    const chunks: Record<OutputStream, string[]> = { stdout: [], stderr: [] };
    const pending: Record<OutputStream, string> = { stdout: "", stderr: "" };
    const onOutput = (stream: OutputStream, text: string): void => {
      chunks[stream].push(text);
      if (request.onLine === undefined) return;
      const lines = (pending[stream] + text).split("\n");
      pending[stream] = lines.pop() ?? "";
      for (const line of lines) request.onLine(stream, this.#mask(line));
    };
    const flush = (): void => {
      if (request.onLine === undefined) return;
      for (const stream of ["stdout", "stderr"] as const) if (pending[stream] !== "") request.onLine(stream, this.#mask(pending[stream]));
    };
    const outcome = (partial: Pick<SpawnOutcome, "exitCode" | "signal" | "timedOut">): SpawnOutcome => ({
      ...partial,
      stdout: this.#mask(chunks.stdout.join("")),
      stderr: this.#mask(chunks.stderr.join("")),
      durationMs: Date.now() - started,
    });
    const aborted = (): SpawnOutcome => {
      flush();
      return outcome({ exitCode: null, signal: "SIGTERM", timedOut: timeout?.aborted === true });
    };
    if (signal?.aborted === true) return aborted();
    try {
      const session = await this.#ensureSession(signal);
      const env: Record<string, string> = {};
      // Klucz dostępu konta jest przekazywany instancji w środowisku procesu, także wtedy, gdy lokalnie pochodzi z pliku albo magazynu.
      for (const [name, value] of Object.entries((await inheritAccessKey(request.env, this.#env)) ?? {})) if (value !== undefined) env[name] = value;
      const frame = await this.#exchange(
        {
          op: "exec",
          strefa: this.descriptor.environment,
          zadanie: session.zadanie,
          argv: request.argv,
          ...(request.cwd !== undefined ? { cwd: request.cwd } : {}),
          ...(Object.keys(env).length > 0 ? { env } : {}),
          ...(request.stdin !== undefined ? { stdin: request.stdin } : {}),
          ...(request.timeoutMs !== undefined ? { limitMs: request.timeoutMs } : {}),
        },
        { signal, onOutput },
      );
      if (!frame.ok) throw this.#refusal(frame, "uruchomienie procesu");
      const result = parseExecResult(frame.wynik);
      if (result === undefined) throw new TransportError("ERR_TRANSPORT_CLOUD_PROTOCOL", "wynik wykonania procesu ma niepoprawny kształt");
      flush();
      return outcome({ exitCode: result.kod, signal: result.sygnal, timedOut: result.przekroczono });
    } catch (error) {
      if (error instanceof ExchangeAborted) return aborted();
      if (error instanceof TransportError && error.code === ABORTED_CODE) return aborted();
      throw error;
    }
  }

  /**
   * Zapisuje plik w środowisku chmurowym, zastępując dotychczasową zawartość.
   *
   * @param path Ścieżka pliku w środowisku.
   * @param content Bajty do zapisania.
   * @param options Opcje przesyłu, w tym sygnał przerwania.
   * @throws TransportError, gdy przesył nie powiedzie się, zostanie przerwany albo brama go odrzuci.
   */
  async putFile(path: string, content: Uint8Array, options: CloudFileOptions = {}): Promise<void> {
    const session = await this.#ensureSession(options.signal);
    try {
      const frame = await this.#exchange(
        {
          op: "put",
          strefa: this.descriptor.environment,
          zadanie: session.zadanie,
          sciezka: path,
          dane: Buffer.from(content).toString("base64"),
          rozmiar: content.byteLength,
        },
        { signal: options.signal },
      );
      if (!frame.ok) throw this.#refusal(frame, "zapis pliku " + path);
    } catch (error) {
      if (error instanceof ExchangeAborted) throw new TransportError(ABORTED_CODE, "zapis pliku " + path + " przerwano");
      throw error;
    }
  }

  /**
   * Odczytuje plik ze środowiska chmurowego.
   *
   * @param path Ścieżka pliku w środowisku.
   * @param options Opcje przesyłu, w tym sygnał przerwania.
   * @returns Bajty pliku.
   * @throws TransportError, gdy przesył nie powiedzie się, zostanie przerwany, brama go odrzuci albo
   *   rozmiar odebranych danych nie zgadza się z zadeklarowanym.
   */
  async getFile(path: string, options: CloudFileOptions = {}): Promise<Uint8Array> {
    const session = await this.#ensureSession(options.signal);
    try {
      const frame = await this.#exchange(
        { op: "get", strefa: this.descriptor.environment, zadanie: session.zadanie, sciezka: path },
        { signal: options.signal },
      );
      if (!frame.ok) throw this.#refusal(frame, "odczyt pliku " + path);
      const result = parseGetResult(frame.wynik);
      if (result === undefined) throw new TransportError("ERR_TRANSPORT_CLOUD_PROTOCOL", "wynik odczytu pliku ma niepoprawny kształt");
      const bytes = new Uint8Array(Buffer.from(result.dane, "base64"));
      if (bytes.byteLength !== result.rozmiar)
        throw new TransportError("ERR_TRANSPORT_CLOUD_PROTOCOL", "rozmiar odebranego pliku nie zgadza się z zadeklarowanym: " + path);
      return bytes;
    } catch (error) {
      if (error instanceof ExchangeAborted) throw new TransportError(ABORTED_CODE, "odczyt pliku " + path + " przerwano");
      throw error;
    }
  }

  /**
   * Zamyka sesję środowiska i zwalnia zasoby transportu. Operacja jest idempotentna. Niepowodzenie
   * zamknięcia po stronie bramy nie jest zgłaszane, ponieważ brama zwalnia sesje także po upływie
   * czasu nieaktywności.
   */
  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    const pending = this.#session;
    this.#session = undefined;
    if (pending === undefined) return;
    const session = await pending.catch(() => undefined);
    if (session === undefined) return;
    await this.#exchange({ op: "koniec", strefa: this.descriptor.environment, zadanie: session.zadanie }).catch(() => undefined);
  }
}

export { CloudTransport, GATEWAY_URL_NOT_CONFIGURED };
export type { CloudTransportOptions, CloudFetch, CloudFileOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
