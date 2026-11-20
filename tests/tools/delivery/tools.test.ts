// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
/**
 * ============================================================================
 *  Danaco Code — testy narzędzi dostarczania
 * ----------------------------------------------------------------------------
 *  Moduł:          delivery (testy)
 *  Odpowiedzialność:
 *                  Weryfikuje narzędzia SendUserMessage, SendFile oraz
 *                  SendUserFile: schematy wejścia, walidację, widoki,
 *                  obsługę zgody, dostarczenie przez transport lokalny i
 *                  wstrzyknięty oraz rejestrację zestawu w rejestrze.
 *  Zależności:     bun:test, delivery, tool, moduł kontekstu testowego.
 *  Autor:          Danaco Official — Danaco Agent
 *  Wersja:         1.1.0
 *  Licencja:       własnościowa (© Danaco Holding Group Sp. z o.o.)
 * ============================================================================
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deliveryTools, registerDelivery } from "../../../src/tools/delivery/index.ts";
import type { DeliveryRequest, FileTransport } from "../../../src/tools/delivery/index.ts";
import { createSendFileTool, createSendUserFileTool } from "../../../src/tools/delivery/send-file.ts";
import { createSendUserMessageTool } from "../../../src/tools/delivery/send-user-message.ts";
import { ToolRegistry } from "../../../src/tools/tool.ts";
import type { ToolContext } from "../../../src/tools/tool.ts";
import { toolContext } from "../toolctx.ts";

let root = "";

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "delivery-tools-")));
  await writeFile(join(root, "raport.txt"), "treść raportu");
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function context(env: Record<string, string> = {}, decision: Parameters<typeof toolContext>[0] = { behavior: "allow" }) {
  const overrides: Partial<ToolContext> = { env, cwd: root, session: { dir: join(root, "sesja"), id: "sesja-testowa" } };
  return toolContext(decision, overrides);
}

describe("zestaw narzędzi", () => {
  test("udostępnia trzy narzędzia w ustalonej kolejności", () => {
    expect(deliveryTools().map((tool) => tool.name)).toEqual(["SendUserMessage", "SendFile", "SendUserFile"]);
  });

  test("rejestruje zestaw w rejestrze i zgłasza duplikat", () => {
    const registry = new ToolRegistry();
    registerDelivery(registry);
    expect(registry.names()).toEqual(["SendFile", "SendUserFile", "SendUserMessage"]);
    expect(() => registerDelivery(registry)).toThrow();
  });
});

describe("SendUserMessage", () => {
  test("buduje widok z domyślnym tytułem i treścią Markdown", async () => {
    const result = await createSendUserMessageTool().run({ message: "  **gotowe**  " }, context());
    expect(result.view.root.kind).toBe("panel");
    expect(result.view.root.title).toBe("Wiadomość");
    expect(result.view.root.severity).toBeUndefined();
    expect(result.view.root.children?.[0]?.kind).toBe("markdown");
    expect(result.data).toEqual({ delivered: true, characters: 10, format: "markdown", severity: "info" });
    expect(result.text).toContain("10 characters");
  });

  test("obsługuje tytuł, ważność i format zwykłego tekstu", async () => {
    const result = await createSendUserMessageTool().run({ message: "uwaga", title: "  Ostrzeżenie ", severity: "warning", format: "plain" }, context());
    expect(result.view.root.title).toBe("Ostrzeżenie");
    expect(result.view.root.severity).toBe("warning");
    expect(result.view.root.props).toEqual({ body: "uwaga" });
  });

  test("odrzuca treść pustą, nietekstową i przekraczającą limit", async () => {
    const tool = createSendUserMessageTool();
    await expect(tool.run({ message: "   " }, context())).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(tool.run({ message: 5 }, context())).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(tool.run({ message: "abcdef" }, context({ DANACO_DELIVERY_MAX_MESSAGE_CHARS: "5" }))).rejects.toMatchObject({ code: "invalid_argument" });
  });

  test("odrzuca niepoprawny tytuł, ważność i format", async () => {
    const tool = createSendUserMessageTool();
    await expect(tool.run({ message: "a", title: 1 }, context())).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(tool.run({ message: "a", severity: "krytyczna" }, context())).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(tool.run({ message: "a", format: "html" }, context())).rejects.toMatchObject({ code: "invalid_argument" });
  });

  test("działa przez rejestr z walidacją schematu", async () => {
    const registry = new ToolRegistry();
    registerDelivery(registry);
    const rejected = await registry.call("SendUserMessage", { message: "a", nieznane: true }, context());
    expect(rejected.ok).toBe(false);
    const accepted = await registry.call("SendUserMessage", { message: "a" }, context());
    expect(accepted.ok).toBe(true);
  });
});

describe("SendFile", () => {
  test("dostarcza plik lokalnie do katalogu wyjściowego sesji", async () => {
    const ctx = context();
    const result = await createSendFileTool().run({ path: "raport.txt", description: "Raport końcowy" }, ctx);
    const location = join(root, "sesja", "outbox", "raport.txt");
    expect(await readFile(location, "utf8")).toBe("treść raportu");
    expect(result.data).toEqual({ delivered: true, name: "raport.txt", bytes: Buffer.byteLength("treść raportu"), mode: "local", location });
    expect(result.view.root.severity).toBe("success");
    expect(JSON.stringify(result.view)).toContain("Raport końcowy");
    expect(ctx.requests).toHaveLength(1);
    expect(ctx.requests[0]).toMatchObject({ tool: "SendFile", sideEffects: "write", target: join(root, "raport.txt") });
  });

  test("stosuje zażądaną nazwę po normalizacji", async () => {
    const result = await createSendFileTool().run({ path: "raport.txt", name: "../nowa.txt" }, context());
    expect((result.data as { name: string }).name).toBe("nowa.txt");
  });

  test("odrzuca plik spoza katalogów dozwolonych bez zgłaszania prośby o zgodę", async () => {
    const ctx = context({ DANACO_DELIVERY_DIRS: join(root, "inny") });
    await expect(createSendFileTool().run({ path: "raport.txt" }, ctx)).rejects.toMatchObject({ code: "protected_path" });
    expect(ctx.requests).toHaveLength(0);
  });

  test("respektuje odmowę i pytanie z kontroli uprawnień", async () => {
    await expect(createSendFileTool().run({ path: "raport.txt" }, context({}, { behavior: "deny", reason: "polityka" }))).rejects.toMatchObject({ code: "permission" });
    await expect(createSendFileTool().run({ path: "raport.txt" }, context({}, { behavior: "ask" }))).rejects.toMatchObject({ code: "permission" });
  });

  test("przerywa dostarczenie po anulowaniu operacji", async () => {
    const controller = new AbortController();
    controller.abort();
    const ctx = toolContext({ behavior: "allow" }, { env: {}, cwd: root, session: { dir: join(root, "sesja"), id: "s" }, signal: controller.signal });
    await expect(createSendFileTool().run({ path: "raport.txt" }, ctx)).rejects.toMatchObject({ code: "aborted" });
  });

  test("odrzuca niepoprawne pola wejścia", async () => {
    const tool = createSendFileTool();
    await expect(tool.run({}, context())).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(tool.run({ path: " " }, context())).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(tool.run({ path: 3 }, context())).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(tool.run({ path: "raport.txt", description: "x".repeat(2001) }, context())).rejects.toMatchObject({ code: "invalid_argument" });
  });

  test("używa transportu wstrzykniętego i przekazuje opis", async () => {
    const requests: DeliveryRequest[] = [];
    const transport: FileTransport = {
      mode: "remote",
      deliver: async (request) => {
        requests.push(request);
        return { location: "zasob://plik", bytes: request.source.size, mode: "remote" };
      },
    };
    const result = await createSendFileTool({ transport }).run({ path: "raport.txt", description: "opis" }, context());
    expect(requests[0]?.description).toBe("opis");
    expect(requests[0]?.sessionId).toBe("sesja-testowa");
    expect((result.data as { location: string }).location).toBe("zasob://plik");
  });

  test("zgłasza brak odbiorcy zdalnego w trybie remote", async () => {
    await expect(createSendFileTool().run({ path: "raport.txt" }, context({ DANACO_DELIVERY_MODE: "remote" }))).rejects.toMatchObject({ code: "transport_unavailable" });
  });

  test("dostarcza przez odbiorcę zdalnego w trybie remote", async () => {
    const uploader = { upload: async () => ({ location: "zasob://zdalny" }) };
    const result = await createSendFileTool({ uploader }).run({ path: "raport.txt" }, context({ DANACO_DELIVERY_MODE: "remote" }));
    expect((result.data as { mode: string }).mode).toBe("remote");
  });
});

describe("SendUserFile", () => {
  test("dostarcza plik z wiadomością wyświetlaną jako Markdown", async () => {
    const ctx = context();
    const result = await createSendUserFileTool().run({ file_path: "raport.txt", message: "**Plik gotowy**", name: "wynik.txt" }, ctx);
    expect(await readFile(join(root, "sesja", "outbox", "wynik.txt"), "utf8")).toBe("treść raportu");
    expect(result.view.root.children?.[0]?.kind).toBe("markdown");
    expect(ctx.requests[0]).toMatchObject({ tool: "SendUserFile", sideEffects: "write" });
  });

  test("nie przekazuje wiadomości transportowi jako opisu pliku", async () => {
    const requests: DeliveryRequest[] = [];
    const transport: FileTransport = {
      mode: "local",
      deliver: async (request) => {
        requests.push(request);
        return { location: "x", bytes: 1, mode: "local" };
      },
    };
    await createSendUserFileTool({ transport }).run({ file_path: "raport.txt", message: "wiadomość" }, context());
    expect(requests[0] !== undefined && "description" in requests[0]).toBe(false);
  });

  test("wymaga ścieżki i wiadomości", async () => {
    const tool = createSendUserFileTool();
    await expect(tool.run({ message: "a" }, context())).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(tool.run({ file_path: "raport.txt" }, context())).rejects.toMatchObject({ code: "invalid_argument" });
  });

  test("działa przez rejestr z walidacją schematu", async () => {
    const registry = new ToolRegistry();
    registerDelivery(registry);
    const rejected = await registry.call("SendUserFile", { file_path: "raport.txt" }, context());
    expect(rejected.ok).toBe(false);
    const accepted = await registry.call("SendUserFile", { file_path: "raport.txt", message: "gotowe" }, context());
    expect(accepted.ok).toBe(true);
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
