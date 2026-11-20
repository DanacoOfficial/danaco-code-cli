// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: cloud-gateway (wspólne wyposażenie testów warstwy wykonania).
// Odpowiedzialność: moduł uruchamia mock bramy Danaco na serwerze `Bun.serve`, który rozumie
//   protokół środowiska chmurowego: otwiera sesję, uruchamia rzeczywiste procesy lokalne ze
//   strumieniowaniem ramek wyjścia, przechowuje pliki przesyłane operacją `put` i zamyka sesję.
//   Mock weryfikuje nagłówek uwierzytelnienia, rejestruje odebrane żądania oraz liczy przerwane
//   połączenia, co pozwala testom sprawdzać przerwanie przez sygnał przerwania.
// Zależności: serwer HTTP i uruchamianie procesów środowiska Bun oraz definicje protokołu chmury
//   (transport/cloud-protocol).
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { Buffer } from "node:buffer";
import { CLOUD_EXCHANGE_PATH, CLOUD_FRAME_MEDIA_TYPE } from "../../src/transport/cloud-protocol.ts";

/**
 * Token użytkownika Danaco akceptowany przez mock bramy.
 */
const GATEWAY_TOKEN = "token-testowy-0123456789";

/**
 * Odebrane żądanie protokołu wraz z nagłówkami HTTP.
 */
interface RecordedRequest {
  headers: Headers;
  body: Record<string, unknown>;
}

/**
 * Konfiguracja zachowania mocka bramy.
 *
 * Pole `bundledPath` zawiera ścieżkę wbudowanego Code CLI zwracaną przy otwarciu sesji albo `null`.
 * Pole `rejectPutWith` zawiera komunikat, którym mock odrzuca zapis pliku, albo wartość `undefined`.
 * Pole `truncateExec` powoduje zakończenie strumienia exec bez ramki końcowej.
 * Pole `execOverride` pozwala podmienić wynik exec dla wskazanego programu na ramki zadane przez test.
 * Pole `accountRefusal` powoduje odpowiedź odmowną ze wskazanym statusem i powodem w treści JSON; powód
 * zawiera klucz dostępu, aby test mógł sprawdzić jego maskowanie.
 */
interface GatewayOptions {
  bundledPath?: string | null;
  rejectPutWith?: string;
  truncateExec?: boolean;
  execOverride?: (argv: string[]) => unknown[] | undefined;
  accountRefusal?: { status: number; message: string };
}

/**
 * Uruchomiony mock bramy. Pole `url` zawiera adres bazowy, pole `requests` listę odebranych żądań,
 * pole `files` zawartość plików zapisanych operacją `put`, pole `disconnects` liczbę połączeń
 * zakończonych przez klienta w trakcie wykonywania procesu, a pole `closed` liczbę zamkniętych sesji.
 */
interface GatewayHandle {
  readonly url: string;
  readonly requests: RecordedRequest[];
  readonly files: Map<string, Uint8Array>;
  disconnects: number;
  closed: number;
  stop(): Promise<void>;
}

const encoder = new TextEncoder();

function frameLine(frame: unknown): Uint8Array {
  return encoder.encode(JSON.stringify(frame) + "\n");
}

function endFrame(ok: boolean, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { typ: "koniec", ok, ...extra };
}

function streamOf(frames: unknown[]): Response {
  return new Response(new Blob(frames.map((frame) => frameLine(frame))), { headers: { "content-type": CLOUD_FRAME_MEDIA_TYPE } });
}

/**
 * Uruchamia mock bramy na wolnym porcie lokalnym.
 *
 * @param options Konfiguracja zachowania mocka.
 * @returns Uchwyt do mocka z adresem, rejestrem żądań i operacją zatrzymania.
 */
function startGateway(options: GatewayOptions = {}): GatewayHandle {
  const requests: RecordedRequest[] = [];
  const files = new Map<string, Uint8Array>();
  const handle: GatewayHandle = {
    url: "",
    requests,
    files,
    disconnects: 0,
    closed: 0,
    stop: async () => {
      await server.stop(true);
    },
  };

  function exec(body: Record<string, unknown>, signal: AbortSignal): Response {
    const argv = body["argv"] as string[];
    const override = options.execOverride?.(argv);
    if (override !== undefined) return streamOf(override);
    const env = { ...process.env, ...((body["env"] as Record<string, string> | undefined) ?? {}) };
    const stdin = body["stdin"];
    const child = Bun.spawn({
      cmd: argv,
      ...(typeof body["cwd"] === "string" ? { cwd: body["cwd"] } : {}),
      env,
      stdin: typeof stdin === "string" ? encoder.encode(stdin) : "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    let aborted = false;
    signal.addEventListener("abort", () => {
      aborted = true;
      handle.disconnects += 1;
      child.kill();
    });
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (frame: unknown): void => {
          try {
            controller.enqueue(frameLine(frame));
          } catch {
            return;
          }
        };
        const pump = async (readable: ReadableStream<Uint8Array>, name: "stdout" | "stderr"): Promise<void> => {
          const reader = readable.getReader();
          const decoder = new TextDecoder();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            send({ typ: "wyjscie", strumien: name, tekst: decoder.decode(value, { stream: true }) });
          }
        };
        await Promise.all([pump(child.stdout as ReadableStream<Uint8Array>, "stdout"), pump(child.stderr as ReadableStream<Uint8Array>, "stderr")]);
        const code = await child.exited;
        if (!aborted && options.truncateExec !== true)
          send(endFrame(true, { wynik: { kod: aborted ? null : code, sygnal: child.signalCode ?? null, przekroczono: false } }));
        try {
          controller.close();
        } catch {
          return;
        }
      },
    });
    return new Response(stream, { headers: { "content-type": CLOUD_FRAME_MEDIA_TYPE } });
  }

  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      if (request.method !== "POST" || url.pathname !== CLOUD_EXCHANGE_PATH) return new Response("nieznany punkt", { status: 404 });
      const authorization = request.headers.get("authorization");
      if (authorization !== "Bearer " + GATEWAY_TOKEN) return new Response("brak uprawnień", { status: 401 });
      const body = (await request.json()) as Record<string, unknown>;
      requests.push({ headers: request.headers, body });
      if (options.accountRefusal !== undefined)
        return Response.json(
          { type: "error", message: options.accountRefusal.message + " (klucz " + GATEWAY_TOKEN + ")" },
          { status: options.accountRefusal.status },
        );
      switch (body["op"]) {
        case "sesja":
          return streamOf([
            { typ: "postep", tekst: "przydzielanie środowiska" },
            endFrame(true, { wynik: { zadanie: "sesja-" + requests.length, wbudowany: options.bundledPath ?? null } }),
          ]);
        case "exec":
          return exec(body, request.signal);
        case "put": {
          if (options.rejectPutWith !== undefined) return streamOf([endFrame(false, { blad: options.rejectPutWith + " " + GATEWAY_TOKEN, kod: "PUT_REFUSED" })]);
          files.set(String(body["sciezka"]), new Uint8Array(Buffer.from(String(body["dane"]), "base64")));
          return streamOf([endFrame(true, { wynik: { rozmiar: body["rozmiar"] } })]);
        }
        case "get": {
          const content = files.get(String(body["sciezka"]));
          if (content === undefined) return streamOf([endFrame(false, { blad: "plik nie istnieje", kod: "NOT_FOUND" })]);
          return streamOf([endFrame(true, { wynik: { dane: Buffer.from(content).toString("base64"), rozmiar: content.byteLength } })]);
        }
        case "koniec":
          handle.closed += 1;
          return streamOf([endFrame(true, { wynik: null })]);
        default:
          return streamOf([endFrame(false, { blad: "nieznana operacja" })]);
      }
    },
  });
  (handle as { url: string }).url = "http://127.0.0.1:" + server.port;
  return handle;
}

export { startGateway, GATEWAY_TOKEN };
export type { GatewayHandle, GatewayOptions, RecordedRequest };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
