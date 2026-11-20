// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
/**
 * ============================================================================
 *  Danaco Code — testy transportu plików dostarczanych
 * ----------------------------------------------------------------------------
 *  Moduł:          delivery/transport (testy)
 *  Odpowiedzialność:
 *                  Weryfikuje transport lokalny (kopiowanie, unikanie
 *                  nadpisań), transport zdalny (przekazanie zawartości
 *                  odbiorcy, obsługa błędów) oraz wybór transportu według
 *                  trybu konfiguracji.
 *  Zależności:     bun:test, delivery/config, delivery/transport, tool.
 *  Autor:          Danaco Official — Danaco Agent
 *  Wersja:         1.1.0
 *  Licencja:       własnościowa (© Danaco Holding Group Sp. z o.o.)
 * ============================================================================
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveDeliveryConfig } from "../../../src/tools/delivery/config.ts";
import { createLocalFileTransport, createRemoteFileTransport, selectTransport } from "../../../src/tools/delivery/transport.ts";
import type { DeliveryRequest, FileTransport, RemoteUpload } from "../../../src/tools/delivery/transport.ts";
import { ToolError } from "../../../src/tools/tool.ts";

let root = "";
let source = "";

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "delivery-transport-")));
  source = join(root, "zrodlo.txt");
  await writeFile(source, "zawartość");
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function request(name = "plik.txt", description?: string): DeliveryRequest {
  return {
    source: { path: source, size: Buffer.byteLength("zawartość"), name: "zrodlo.txt" },
    name,
    sessionId: "sesja",
    signal: new AbortController().signal,
    ...(description !== undefined ? { description } : {}),
  };
}

describe("transport lokalny", () => {
  test("kopiuje plik do katalogu wyjściowego i tworzy katalog", async () => {
    const transport = createLocalFileTransport(join(root, "wyjscie", "glebiej"));
    const receipt = await transport.deliver(request());
    expect(receipt.mode).toBe("local");
    expect(receipt.location).toBe(join(root, "wyjscie", "glebiej", "plik.txt"));
    expect(await readFile(receipt.location, "utf8")).toBe("zawartość");
  });

  test("nie nadpisuje istniejących plików, lecz nadaje numer", async () => {
    const transport = createLocalFileTransport(join(root, "wyjscie"));
    const first = await transport.deliver(request());
    const second = await transport.deliver(request());
    const third = await transport.deliver(request("bez-rozszerzenia"));
    const fourth = await transport.deliver(request("bez-rozszerzenia"));
    expect(first.location.endsWith("plik.txt")).toBe(true);
    expect(second.location.endsWith("plik-1.txt")).toBe(true);
    expect(third.location.endsWith("bez-rozszerzenia")).toBe(true);
    expect(fourth.location.endsWith("bez-rozszerzenia-1")).toBe(true);
  });

  test("zgłasza delivery_failed, gdy źródło nie istnieje", async () => {
    const transport = createLocalFileTransport(join(root, "wyjscie"));
    const missing: DeliveryRequest = { ...request(), source: { path: join(root, "brak"), size: 1, name: "brak" } };
    await expect(transport.deliver(missing)).rejects.toMatchObject({ code: "delivery_failed" });
  });
});

describe("transport zdalny", () => {
  test("przekazuje zawartość, nazwę, sesję i opis odbiorcy", async () => {
    const received: RemoteUpload[] = [];
    const transport = createRemoteFileTransport({
      upload: async (upload) => {
        received.push(upload);
        return { location: "zasob://1" };
      },
    });
    const receipt = await transport.deliver(request("plik.txt", "opis"));
    expect(receipt).toEqual({ location: "zasob://1", bytes: Buffer.byteLength("zawartość"), mode: "remote" });
    expect(received).toHaveLength(1);
    expect(received[0]?.name).toBe("plik.txt");
    expect(received[0]?.sessionId).toBe("sesja");
    expect(received[0]?.description).toBe("opis");
    expect(Buffer.from(received[0]?.bytes ?? new Uint8Array()).toString("utf8")).toBe("zawartość");
  });

  test("pomija opis, gdy nie podano", async () => {
    let seen: RemoteUpload | undefined;
    const transport = createRemoteFileTransport({
      upload: async (upload) => {
        seen = upload;
        return { location: "zasob://2" };
      },
    });
    await transport.deliver(request());
    expect(seen !== undefined && "description" in seen).toBe(false);
  });

  test("opakowuje błąd odbiorcy w delivery_failed", async () => {
    const transport = createRemoteFileTransport({
      upload: async () => {
        throw new Error("odmowa odbiorcy");
      },
    });
    await expect(transport.deliver(request())).rejects.toMatchObject({ code: "delivery_failed" });
  });

  test("opakowuje wartość niebędącą błędem w delivery_failed", async () => {
    const transport = createRemoteFileTransport({
      upload: async () => {
        throw "tekst";
      },
    });
    await expect(transport.deliver(request())).rejects.toMatchObject({ code: "delivery_failed", message: "Remote delivery failed: tekst" });
  });
});

describe("selectTransport", () => {
  test("wybiera transport lokalny dla trybu local", () => {
    const config = resolveDeliveryConfig({}, root, root);
    expect(selectTransport(config).mode).toBe("local");
  });

  test("wybiera transport zdalny dla trybu remote z odbiorcą", () => {
    const config = resolveDeliveryConfig({ DANACO_DELIVERY_MODE: "remote" }, root, root);
    expect(selectTransport(config, undefined, { upload: async () => ({ location: "x" }) }).mode).toBe("remote");
  });

  test("zgłasza transport_unavailable dla trybu remote bez odbiorcy", () => {
    const config = resolveDeliveryConfig({ DANACO_DELIVERY_MODE: "remote" }, root, root);
    expect(() => selectTransport(config)).toThrow(ToolError);
  });

  test("daje pierwszeństwo transportowi wstrzykniętemu", () => {
    const injected: FileTransport = { mode: "remote", deliver: async () => ({ location: "x", bytes: 1, mode: "remote" }) };
    const config = resolveDeliveryConfig({}, root, root);
    expect(selectTransport(config, injected)).toBe(injected);
  });
});

/**
 * ============================================================================
 *  (c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.].
 *  Wszelkie prawa zastrzeżone. Oprogramowanie własnościowe i poufne.
 *  Wsparcie: support@danaco-group.pl
 *  Danaco Code 1.1.0 — koniec pliku.
 * ============================================================================
 */
