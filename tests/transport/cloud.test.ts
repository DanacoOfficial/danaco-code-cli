// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: cloud.test (testy transportu środowiska chmurowego).
// Odpowiedzialność: testy sprawdzają transport środowiska chmurowego wobec mocka bramy Danaco:
//   wykonanie procesu ze strumieniowaniem wyjścia i kodem wyjścia, przesył pliku w obu kierunkach,
//   operacje plikowe, odrzucenie uwierzytelnienia, przerwanie sygnałem przerwania, brak adresu bramy
//   oraz zamknięcie sesji.
// Zależności: transport środowiska chmurowego (transport/cloud), definicje błędów warstwy wykonania
//   (transport/transport) oraz mock bramy (cloud-gateway).
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CloudTransport, GATEWAY_URL_NOT_CONFIGURED } from "../../src/transport/cloud.ts";
import { TransportError } from "../../src/transport/transport.ts";
import { ApiError, AuthenticationError, PermissionDeniedError } from "../../src/sdk/errors.ts";
import { GATEWAY_TOKEN, startGateway } from "./cloud-gateway.ts";
import type { GatewayHandle } from "./cloud-gateway.ts";
import type { CloudTargetDescriptor } from "../../src/config/targets.ts";
import type { OutputStream } from "../../src/transport/transport.ts";

const TARGET: CloudTargetDescriptor = { kind: "cloud", environment: "linux", environmentId: "srodowisko-7", profile: "kompilacja" };

let gateway: GatewayHandle;
const transports: CloudTransport[] = [];

const EMPTY_HOME = join(tmpdir(), "cloud-test-bez-magazynu-kluczy");

function envFor(handle: GatewayHandle, key: string | undefined = GATEWAY_TOKEN): Record<string, string | undefined> {
  return { DANACO_API_GATEWAY_URL: handle.url, DANACO_ACCESS_KEY: key };
}

function open(handle: GatewayHandle, env: Record<string, string | undefined> = envFor(handle)): CloudTransport {
  const transport = new CloudTransport({ target: TARGET, env, credentialDeps: { home: () => EMPTY_HOME } });
  transports.push(transport);
  return transport;
}

async function failure(promise: Promise<unknown>): Promise<TransportError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof TransportError) return error;
    throw error;
  }
  throw new Error("oczekiwano błędu transportu");
}

async function rejection(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof Error) return error;
    throw error;
  }
  throw new Error("oczekiwano błędu");
}

beforeAll(() => {
  gateway = startGateway();
});

afterEach(async () => {
  for (const transport of transports.splice(0)) await transport.close();
});

afterAll(async () => {
  await gateway.stop();
});

test("cloud: exec strumieniuje wyjście na bieżąco i zwraca kod wyjścia", async () => {
  const transport = open(gateway);
  const lines: Array<{ stream: OutputStream; line: string; at: number }> = [];
  const outcome = await transport.spawn({
    argv: ["sh", "-c", "echo pierwszy; sleep 0.4; echo ostrzeżenie >&2; printf 'ostatni bez nowego wiersza'; exit 3"],
    onLine: (stream, line) => lines.push({ stream, line, at: Date.now() }),
  });
  expect(outcome.exitCode).toBe(3);
  expect(outcome.signal).toBeNull();
  expect(outcome.timedOut).toBe(false);
  expect(outcome.stdout).toBe("pierwszy\nostatni bez nowego wiersza");
  expect(outcome.stderr).toBe("ostrzeżenie\n");
  expect(lines.map((entry) => entry.stream + ":" + entry.line)).toEqual([
    "stdout:pierwszy",
    "stderr:ostrzeżenie",
    "stdout:ostatni bez nowego wiersza",
  ]);
  const first = lines[0];
  const second = lines[1];
  if (first === undefined || second === undefined) throw new Error("brak wierszy wyjścia");
  expect(second.at - first.at).toBeGreaterThanOrEqual(300);
});

test("cloud: żądania niosą tożsamość użytkownika, parametry środowiska oraz dane procesu", async () => {
  const handle = startGateway();
  try {
    const transport = open(handle);
    const outcome = await transport.spawn({
      argv: ["sh", "-c", "cat; echo \"$ZMIENNA_TESTOWA\"; pwd"],
      cwd: tmpdir(),
      env: { ZMIENNA_TESTOWA: "wartość", POMINIETA: undefined },
      stdin: "dane wejściowe\n",
    });
    expect(outcome.exitCode).toBe(0);
    expect(outcome.stdout.startsWith("dane wejściowe\nwartość\n")).toBe(true);
    const [session, exec] = handle.requests;
    if (session === undefined || exec === undefined) throw new Error("brak żądań");
    expect(session.headers.get("authorization")).toBe("Bearer " + GATEWAY_TOKEN);
    expect(session.body).toMatchObject({ op: "sesja", strefa: "linux", srodowisko: "srodowisko-7", profil: "kompilacja", klient: "danaco-code" });
    expect(exec.body).toMatchObject({
      op: "exec",
      strefa: "linux",
      zadanie: "sesja-1",
      cwd: tmpdir(),
      env: { ZMIENNA_TESTOWA: "wartość" },
      stdin: "dane wejściowe\n",
    });
    expect((exec.body["env"] as Record<string, string>)["POMINIETA"]).toBeUndefined();
  } finally {
    await handle.stop();
  }
});

test("cloud: sesja jest otwierana raz, a zamknięcie jest idempotentne i kończy sesję w bramie", async () => {
  const handle = startGateway();
  try {
    const transport = open(handle);
    await transport.spawn({ argv: ["true"] });
    await transport.spawn({ argv: ["true"] });
    expect(handle.requests.filter((request) => request.body["op"] === "sesja")).toHaveLength(1);
    await transport.close();
    await transport.close();
    expect(handle.closed).toBe(1);
    const error = await failure(transport.spawn({ argv: ["true"] }));
    expect(error.code).toBe("ERR_TRANSPORT_CLOUD_CLOSED");
  } finally {
    await handle.stop();
  }
});

test("cloud: zamknięcie transportu bez użycia nie kontaktuje się z bramą", async () => {
  const handle = startGateway();
  try {
    await open(handle).close();
    expect(handle.requests).toHaveLength(0);
  } finally {
    await handle.stop();
  }
});

test("cloud: przesył pliku w obu kierunkach zachowuje bajty binarne", async () => {
  const handle = startGateway();
  try {
    const transport = open(handle);
    const content = new Uint8Array([0, 1, 2, 250, 251, 252, 255, 10, 13]);
    await transport.putFile("/praca/plik.bin", content);
    expect(handle.files.get("/praca/plik.bin")).toEqual(content);
    expect(await transport.getFile("/praca/plik.bin")).toEqual(content);
    const put = handle.requests.find((request) => request.body["op"] === "put");
    expect(put?.body).toMatchObject({ sciezka: "/praca/plik.bin", rozmiar: content.byteLength });
  } finally {
    await handle.stop();
  }
});

test("cloud: fs zapisuje i odczytuje tekst UTF-8 przez przesył pliku", async () => {
  const handle = startGateway();
  try {
    const transport = open(handle);
    await transport.fs.writeFile("/praca/notatka.txt", "zażółć gęślą jaźń");
    expect(await transport.fs.readFile("/praca/notatka.txt")).toBe("zażółć gęślą jaźń");
    expect(handle.requests.some((request) => request.body["op"] === "exec")).toBe(false);
  } finally {
    await handle.stop();
  }
});

test("cloud: odczyt nieistniejącego pliku zgłasza odrzucenie przez bramę", async () => {
  const transport = open(gateway);
  const error = await failure(transport.getFile("/brak/pliku"));
  expect(error.code).toBe("ERR_TRANSPORT_CLOUD_REFUSED");
  expect(error.message).toContain("NOT_FOUND");
  expect(error.message).toContain("plik nie istnieje");
});

test("cloud: odrzucony zapis maskuje token w komunikacie błędu", async () => {
  const handle = startGateway({ rejectPutWith: "zapis zablokowany" });
  try {
    const transport = open(handle);
    const error = await failure(transport.putFile("/praca/x", new Uint8Array([1])));
    expect(error.code).toBe("ERR_TRANSPORT_CLOUD_REFUSED");
    expect(error.message).toContain("zapis zablokowany");
    expect(error.message).toContain("[MASKED: token]");
    expect(error.message).not.toContain(GATEWAY_TOKEN);
  } finally {
    await handle.stop();
  }
});

test("cloud: operacje plikowe środowiska wykonują się przez exec", async () => {
  const transport = open(gateway);
  const root = await mkdtemp(join(tmpdir(), "cloud-fs-"));
  try {
    const nested = join(root, "a", "b");
    await transport.fs.mkdir(nested, { recursive: true });
    expect(await transport.fs.exists(nested)).toBe(true);
    expect((await transport.fs.stat(nested)).isDirectory).toBe(true);
    expect(await transport.fs.list(join(root, "a"))).toEqual(["b"]);
    await transport.fs.remove(join(root, "a"), { recursive: true });
    expect(await transport.fs.exists(nested)).toBe(false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("cloud: nieznany albo unieważniony klucz (401) kończy się błędem AuthenticationError", async () => {
  const transport = open(gateway, envFor(gateway, "klucz-niewlasciwy"));
  const error = await rejection(transport.spawn({ argv: ["true"] }));
  expect(error).toBeInstanceOf(AuthenticationError);
  expect((error as AuthenticationError).status).toBe(401);
  expect(error.message).not.toContain("klucz-niewlasciwy");
});

test("cloud: wyczerpany limit konta (402) niesie powód podany przez bramę z zamaskowanym kluczem", async () => {
  const handle = startGateway({ accountRefusal: { status: 402, message: "limit konta wyczerpany, doładuj konto" } });
  try {
    const error = await rejection(open(handle).spawn({ argv: ["true"] }));
    expect(error).toBeInstanceOf(ApiError);
    expect(error).not.toBeInstanceOf(AuthenticationError);
    expect(error).not.toBeInstanceOf(PermissionDeniedError);
    expect((error as ApiError).status).toBe(402);
    expect(error.message).toContain("limit konta wyczerpany, doładuj konto");
    expect(error.message).toContain("[MASKED: token]");
    expect(error.message).not.toContain(GATEWAY_TOKEN);
    expect(handle.requests).toHaveLength(1);
  } finally {
    await handle.stop();
  }
});

test("cloud: zablokowane konto (403) kończy się błędem PermissionDeniedError bez ponowienia", async () => {
  const handle = startGateway({ accountRefusal: { status: 403, message: "konto zablokowane" } });
  try {
    const transport = open(handle);
    const error = await rejection(transport.putFile("/x", new Uint8Array([1])));
    expect(error).toBeInstanceOf(PermissionDeniedError);
    expect((error as PermissionDeniedError).status).toBe(403);
    expect(error.message).toContain("konto zablokowane");
    expect(error.message).not.toContain(GATEWAY_TOKEN);
    expect(handle.requests).toHaveLength(1);
  } finally {
    await handle.stop();
  }
});

test("cloud: odmowa bez treści zachowuje status w komunikacie", async () => {
  const handle = startGateway({ accountRefusal: { status: 401, message: "" } });
  try {
    const error = await rejection(open(handle).getFile("/x"));
    expect(error).toBeInstanceOf(AuthenticationError);
  } finally {
    await handle.stop();
  }
});

test("cloud: brak klucza dostępu konta kończy się jawnym błędem bez kontaktu z bramą", async () => {
  const handle = startGateway();
  try {
    const transport = open(handle, { DANACO_API_GATEWAY_URL: handle.url });
    const error = await failure(transport.spawn({ argv: ["true"] }));
    expect(error.code).toBe("ERR_TRANSPORT_CLOUD_AUTH_MISSING");
    expect(error.message).toContain("DANACO_ACCESS_KEY");
    expect(handle.requests).toHaveLength(0);
  } finally {
    await handle.stop();
  }
});

test("cloud: klucz dostępu konta idzie wyłącznie jako Bearer, a poświadczenia dostawcy modelu są pomijane", async () => {
  const handle = startGateway();
  try {
    const env = {
      ...envFor(handle),
      DANACO_AUTH_API_KEY: "klucz-dostawcy-modelu",
      DANACO_AUTH_TOKEN: "token-dostawcy-modelu",
    };
    const outcome = await open(handle, env).spawn({ argv: ["true"] });
    expect(outcome.exitCode).toBe(0);
    expect(handle.requests.length).toBeGreaterThan(0);
    for (const request of handle.requests) {
      expect(request.headers.get("authorization")).toBe("Bearer " + GATEWAY_TOKEN);
      expect(request.headers.get("x-api-key")).toBeNull();
      expect(JSON.stringify(request.body)).not.toContain("dostawcy-modelu");
    }
  } finally {
    await handle.stop();
  }
});

test("cloud: same poświadczenia dostawcy modelu nie wystarczają do uwierzytelnienia w bramie", async () => {
  const handle = startGateway();
  try {
    const env = {
      DANACO_API_GATEWAY_URL: handle.url,
      DANACO_AUTH_API_KEY: "klucz-dostawcy-modelu",
      DANACO_AUTH_TOKEN: "token-dostawcy-modelu",
    };
    const error = await failure(open(handle, env).spawn({ argv: ["true"] }));
    expect(error.code).toBe("ERR_TRANSPORT_CLOUD_AUTH_MISSING");
    expect(handle.requests).toHaveLength(0);
  } finally {
    await handle.stop();
  }
});

test("cloud: klucz dostępu konta może pochodzić z pliku albo z aliasu dawnej zmiennej", async () => {
  const handle = startGateway();
  const root = await mkdtemp(join(tmpdir(), "cloud-klucz-"));
  try {
    const file = join(root, "klucz");
    await writeFile(file, GATEWAY_TOKEN + "\n");
    const fromFile = await open(handle, { DANACO_API_GATEWAY_URL: handle.url, DANACO_ACCESS_KEY_FILE: file }).spawn({ argv: ["true"] });
    expect(fromFile.exitCode).toBe(0);
    const fromAlias = await open(handle, { DANACO_API_GATEWAY_URL: handle.url, DANACO_USER_TOKEN: GATEWAY_TOKEN }).spawn({ argv: ["true"] });
    expect(fromAlias.exitCode).toBe(0);
  } finally {
    await handle.stop();
    await rm(root, { recursive: true, force: true });
  }
});

test("cloud: brak adresu bramy zgłasza błąd GATEWAY_URL_NOT_CONFIGURED", async () => {
  const transport = new CloudTransport({ target: TARGET, env: { DANACO_ACCESS_KEY: GATEWAY_TOKEN }, credentialDeps: { home: () => EMPTY_HOME } });
  const spawnError = await failure(transport.spawn({ argv: ["true"] }));
  expect(spawnError.code).toBe("GATEWAY_URL_NOT_CONFIGURED");
  expect(spawnError.code).toBe(GATEWAY_URL_NOT_CONFIGURED);
  expect((await failure(transport.putFile("/x", new Uint8Array()))).code).toBe("GATEWAY_URL_NOT_CONFIGURED");
  expect((await failure(transport.getFile("/x"))).code).toBe("GATEWAY_URL_NOT_CONFIGURED");
  await transport.close();
});

test("cloud: przerwanie sygnałem kończy proces w bramie i zwraca dotychczasowe wyjście", async () => {
  const handle = startGateway();
  try {
    const transport = open(handle);
    const controller = new AbortController();
    const seen: string[] = [];
    const pending = transport.spawn({
      argv: ["sh", "-c", "echo start; sleep 30; echo koniec"],
      signal: controller.signal,
      onLine: (_stream, line) => {
        seen.push(line);
        if (line === "start") controller.abort();
      },
    });
    const outcome = await pending;
    expect(outcome.exitCode).toBeNull();
    expect(outcome.signal).toBe("SIGTERM");
    expect(outcome.timedOut).toBe(false);
    expect(outcome.stdout).toBe("start\n");
    expect(seen).toEqual(["start"]);
    const deadline = Date.now() + 3000;
    while (handle.disconnects === 0 && Date.now() < deadline) await Bun.sleep(20);
    expect(handle.disconnects).toBe(1);
  } finally {
    await handle.stop();
  }
});

test("cloud: sygnał przerwania ustawiony przed wywołaniem nie kontaktuje się z bramą", async () => {
  const handle = startGateway();
  try {
    const transport = open(handle);
    const outcome = await transport.spawn({ argv: ["sleep", "30"], signal: AbortSignal.abort() });
    expect(outcome.signal).toBe("SIGTERM");
    expect(handle.requests).toHaveLength(0);
  } finally {
    await handle.stop();
  }
});

test("cloud: przerwanie przesyłu pliku zgłasza błąd przerwania", async () => {
  const transport = open(gateway);
  const error = await failure(transport.getFile("/x", { signal: AbortSignal.abort() }));
  expect(error.code).toBe("ERR_TRANSPORT_CLOUD_ABORTED");
});

test("cloud: limit czasu bramy jest raportowany jako przekroczenie czasu", async () => {
  const handle = startGateway({
    execOverride: (argv) =>
      argv[0] === "wolny" ? [{ typ: "koniec", ok: true, wynik: { kod: null, sygnal: "SIGKILL", przekroczono: true } }] : undefined,
  });
  try {
    const transport = open(handle);
    const outcome = await transport.spawn({ argv: ["wolny"], timeoutMs: 500 });
    expect(outcome.timedOut).toBe(true);
    expect(outcome.signal).toBe("SIGKILL");
    expect(handle.requests.find((request) => request.body["op"] === "exec")?.body["limitMs"]).toBe(500);
  } finally {
    await handle.stop();
  }
});

test("cloud: strumień bez ramki końcowej i ramka o błędnym kształcie są błędami protokołu", async () => {
  const truncated = startGateway({ truncateExec: true });
  try {
    const error = await failure(open(truncated).spawn({ argv: ["echo", "x"] }));
    expect(error.code).toBe("ERR_TRANSPORT_CLOUD_PROTOCOL");
  } finally {
    await truncated.stop();
  }
  const malformed = startGateway({ execOverride: () => [{ typ: "nieznany" }] });
  try {
    const error = await failure(open(malformed).spawn({ argv: ["echo", "x"] }));
    expect(error.code).toBe("ERR_TRANSPORT_CLOUD_PROTOCOL");
  } finally {
    await malformed.stop();
  }
});

test("cloud: odrzucenie exec przez bramę niesie komunikat i kod przyczyny", async () => {
  const handle = startGateway({
    execOverride: () => [{ typ: "koniec", ok: false, blad: "program niedozwolony", kod: "POLICY" }],
  });
  try {
    const error = await failure(open(handle).spawn({ argv: ["zabroniony"] }));
    expect(error.code).toBe("ERR_TRANSPORT_CLOUD_REFUSED");
    expect(error.message).toContain("POLICY");
    expect(error.message).toContain("program niedozwolony");
  } finally {
    await handle.stop();
  }
});

test("cloud: pusta lista argumentów jest odrzucana przed kontaktem z bramą", async () => {
  const handle = startGateway();
  try {
    const error = await failure(open(handle).spawn({ argv: [] }));
    expect(error.code).toBe("ERR_TRANSPORT_EMPTY_ARGV");
    expect(handle.requests).toHaveLength(0);
  } finally {
    await handle.stop();
  }
});

test("cloud: nieosiągalna brama kończy się błędem połączenia z zamaskowanym tokenem", async () => {
  const handle = startGateway();
  const env = envFor(handle);
  await handle.stop();
  const error = await failure(open(handle, env).spawn({ argv: ["true"] }));
  expect(error.code).toBe("ERR_TRANSPORT_CLOUD_CONNECT");
  expect(error.message).not.toContain(GATEWAY_TOKEN);
});

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
