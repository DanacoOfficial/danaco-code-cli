/**
 * Moduł testowy: trigger
 *
 * Odpowiedzialność: zestaw testów podsystemu wyzwalaczy zdalnych obejmuje konfigurację DANACO_TRIGGER_*,
 * magazyn wyzwalaczy i dziennik uruchomień, obsługę żądań webhooków, wiązanie nasłuchu oraz narzędzie RemoteTrigger.
 *
 * Zależności: bun:test, config, shared, tools/tool, tools/trigger.
 *
 * Autor: Danaco Official — Danaco Agent
 * Wersja: 1.1.0
 * Licencja: Licencja własnościowa Danaco Official; szczegóły w pliku LICENSE produktu.
 */

import { describe, expect, test } from "bun:test";
import { resolveConfig } from "../../../src/config/index.ts";
import type { EnvSource } from "../../../src/config/index.ts";
import type { Clock, RandomBytes } from "../../../src/shared/index.ts";
import { ToolRegistry } from "../../../src/tools/tool.ts";
import type { PermissionDecision, ToolContext } from "../../../src/tools/tool.ts";
import {
  REMOTE_TRIGGER,
  SECRET_HEADER,
  TRIGGER_ID_PREFIX,
  TriggerStore,
  bunListenerBinder,
  createTriggerModule,
  createWebhookHandler,
  extractTriggerId,
  normalizePath,
  readSecret,
  resolveTriggerConfig,
  webhookUrl,
} from "../../../src/tools/trigger/index.ts";
import type { ListenerOptions, TriggerEvent } from "../../../src/tools/trigger/index.ts";

/** Źródło losowości o rosnących, deterministycznych wartościach. */
function counterRandom(): RandomBytes {
  let counter = 0;
  return (length) => {
    counter += 1;
    const bytes = new Uint8Array(length);
    bytes[0] = counter & 255;
    bytes[1] = (counter >> 8) & 255;
    return bytes;
  };
}

/** Zegar o ręcznie ustawianym czasie. */
function fakeClock(start = 1_700_000_000_000): Clock & { advance(ms: number): void } {
  let now = start;
  return {
    now: () => now,
    monotonicNow: () => now,
    setTimeout: () => () => undefined,
    advance: (ms) => {
      now += ms;
    },
  };
}

/** Buduje kontekst narzędzia z zadanym wynikiem bramki uprawnień oraz zmiennymi środowiskowymi. */
function makeContext(decision: PermissionDecision = { behavior: "allow" }, env: EnvSource = {}): ToolContext {
  return {
    config: resolveConfig(env),
    env,
    clock: fakeClock(),
    signal: new AbortController().signal,
    cwd: ".",
    session: { dir: ".", id: "trigger-test" },
    emit: () => undefined,
    permission: async () => decision,
  };
}

/** Buduje magazyn o domyślnej konfiguracji z deterministycznymi identyfikatorami. */
function makeStore(env: EnvSource = {}, dispatcher?: (event: TriggerEvent) => Promise<void>, clock: Clock = fakeClock()): TriggerStore {
  const config = resolveTriggerConfig(env);
  return new TriggerStore(dispatcher === undefined ? { config, clock, random: counterRandom() } : { config, clock, random: counterRandom(), dispatcher });
}

/** Tworzy żądanie POST do webhooka. */
function hook(path: string, secret: string | undefined, body = "{}", method = "POST"): Request {
  const headers: Record<string, string> = {};
  if (secret !== undefined) headers[SECRET_HEADER] = secret;
  return new Request("http://localhost" + path, method === "GET" ? { method } : { method, headers, body });
}

describe("konfiguracja DANACO_TRIGGER_*", () => {
  test("zwraca wartości domyślne", () => {
    const config = resolveTriggerConfig({});
    expect(config.listenAddress).toBe("127.0.0.1");
    expect(config.listenPort).toBe(18490);
    expect(config.listenPath).toBe("/hooks");
    expect(config.publicUrl).toBeUndefined();
    expect(config.maxTriggers).toBe(64);
    expect(config.logLimit).toBe(200);
    expect(config.payloadMax).toBe(65536);
    expect(config.promptMax).toBe(4000);
  });

  test("odczytuje i normalizuje zmienne środowiskowe", () => {
    const config = resolveTriggerConfig({
      DANACO_TRIGGER_LISTEN_ADDRESS: "0.0.0.0",
      DANACO_TRIGGER_LISTEN_PORT: "70000",
      DANACO_TRIGGER_LISTEN_PATH: "events//",
      DANACO_TRIGGER_PUBLIC_URL: "https://hooks.example.test/",
      DANACO_TRIGGER_MAX_TRIGGERS: "0",
      DANACO_TRIGGER_LOG_LIMIT: "5.9",
    });
    expect(config.listenAddress).toBe("0.0.0.0");
    expect(config.listenPort).toBe(65535);
    expect(config.listenPath).toBe("/events");
    expect(config.publicUrl).toBe("https://hooks.example.test");
    expect(config.maxTriggers).toBe(1);
    expect(config.logLimit).toBe(5);
  });

  test("normalizePath obsługuje pustą ścieżkę", () => {
    expect(normalizePath("  ")).toBe("/hooks");
    expect(normalizePath("/a/")).toBe("/a");
  });

  test("webhookUrl wyprowadza adres z nasłuchu albo z adresu publicznego", () => {
    expect(webhookUrl(resolveTriggerConfig({}), "trg-1")).toBe("http://127.0.0.1:18490/hooks/trg-1");
    expect(webhookUrl(resolveTriggerConfig({ DANACO_TRIGGER_LISTEN_ADDRESS: "::1" }), "trg-1")).toBe("http://[::1]:18490/hooks/trg-1");
    expect(webhookUrl(resolveTriggerConfig({ DANACO_TRIGGER_PUBLIC_URL: "https://h.test" }), "trg-1")).toBe("https://h.test/hooks/trg-1");
  });
});

describe("magazyn wyzwalaczy", () => {
  test("tworzy wyzwalacz, listuje go i nie ujawnia sekretu w definicji", () => {
    const store = makeStore();
    const created = store.create({ name: "deploy", prompt: "Run the deployment checks", description: "Deployment hook" });
    if (!created.ok) throw created.error;
    expect(created.value.trigger.id.startsWith(TRIGGER_ID_PREFIX)).toBe(true);
    expect(created.value.secret.startsWith("dts_")).toBe(true);
    expect(created.value.secret).toHaveLength(4 + 64);
    expect(JSON.stringify(store.list())).not.toContain(created.value.secret);
    expect(store.get(created.value.trigger.id)?.name).toBe("deploy");
    expect(store.get("trg-missing")).toBeUndefined();
  });

  test("odrzuca nieprawidłowe dane wejściowe", () => {
    const store = makeStore({ DANACO_TRIGGER_PROMPT_MAX: "10", DANACO_TRIGGER_MAX_TRIGGERS: "1" });
    const codes = [
      store.create({ name: "bad name", prompt: "x" }),
      store.create({ name: "ok", prompt: "   " }),
      store.create({ name: "ok", prompt: "x".repeat(11) }),
      store.create({ name: "ok", prompt: "x", description: "d".repeat(501) }),
    ].map((result) => (result.ok ? "ok" : result.error.code));
    expect(codes).toEqual(["invalid_argument", "invalid_argument", "invalid_argument", "invalid_argument"]);
    expect(store.create({ name: "first", prompt: "x" }).ok).toBe(true);
    const limited = store.create({ name: "second", prompt: "x" });
    expect(!limited.ok && limited.error.code).toBe("limit_reached");
  });

  test("odrzuca powtórzoną nazwę", () => {
    const store = makeStore();
    store.create({ name: "same", prompt: "x" });
    const duplicate = store.create({ name: "same", prompt: "y" });
    expect(!duplicate.ok && duplicate.error.code).toBe("duplicate_name");
  });

  test("usuwa wyzwalacz i jego dziennik", async () => {
    const store = makeStore();
    const created = store.create({ name: "gone", prompt: "x" });
    if (!created.ok) throw created.error;
    expect(store.remove(created.value.trigger.id)).toBe(true);
    expect(store.remove(created.value.trigger.id)).toBe(false);
    const log = store.log(created.value.trigger.id);
    expect(!log.ok && log.error.code).toBe("not_found");
    const delivered = await store.deliver(created.value.trigger.id, created.value.secret, { payload: "{}" });
    expect(!delivered.ok && delivered.error.code).toBe("not_found");
  });

  test("akceptuje zgłoszenie, przekazuje zdarzenie wykonawcy i zapisuje wpis dziennika", async () => {
    const events: TriggerEvent[] = [];
    const clock = fakeClock();
    const store = makeStore({}, async (event) => void events.push(event), clock);
    const created = store.create({ name: "build", prompt: "Summarize the build" });
    if (!created.ok) throw created.error;
    clock.advance(5000);
    const result = await store.deliver(created.value.trigger.id, created.value.secret, { payload: "zażółć", source: "10.0.0.1" });
    if (!result.ok) throw result.error;
    expect(result.value.outcome).toBe("accepted");
    expect(result.value.payloadBytes).toBe(new TextEncoder().encode("zażółć").length);
    expect(result.value.source).toBe("10.0.0.1");
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toBe("zażółć");
    expect(events[0]?.trigger.prompt).toBe("Summarize the build");
    const definition = store.get(created.value.trigger.id);
    expect(definition?.fireCount).toBe(1);
    expect(definition?.lastFiredAt).toBe(1_700_000_005_000);
  });

  test("odrzuca błędny sekret i zbyt duży ładunek, zapisując odrzucenia w dzienniku", async () => {
    const store = makeStore({ DANACO_TRIGGER_PAYLOAD_MAX: "4" });
    const created = store.create({ name: "strict", prompt: "x" });
    if (!created.ok) throw created.error;
    const id = created.value.trigger.id;
    const wrong = await store.deliver(id, "dts_wrong", { payload: "ab" });
    const large = await store.deliver(id, created.value.secret, { payload: "abcde" });
    expect(!wrong.ok && wrong.error.code).toBe("unauthorized");
    expect(!large.ok && large.error.code).toBe("payload_too_large");
    const log = store.log(id);
    if (!log.ok) throw log.error;
    expect(log.value.map((entry) => entry.outcome)).toEqual(["rejected", "rejected"]);
    expect(store.get(id)?.fireCount).toBe(0);
  });

  test("zapisuje błąd wykonawcy jako wynik failed", async () => {
    const store = makeStore({}, async () => {
      throw new Error("executor unavailable");
    });
    const created = store.create({ name: "fail", prompt: "x" });
    if (!created.ok) throw created.error;
    const result = await store.deliver(created.value.trigger.id, created.value.secret, { payload: "" });
    expect(!result.ok && result.error.code).toBe("dispatch_failed");
    const log = store.log(created.value.trigger.id);
    if (!log.ok) throw log.error;
    expect(log.value[0]?.outcome).toBe("failed");
    expect(log.value[0]?.detail).toBe("executor unavailable");
  });

  test("przycina dziennik do limitu, zwraca wpisy od najnowszego i stosuje limit odczytu", async () => {
    const store = makeStore({ DANACO_TRIGGER_LOG_LIMIT: "3" });
    const created = store.create({ name: "ring", prompt: "x" });
    if (!created.ok) throw created.error;
    for (const payload of ["1", "2", "3", "4", "5"]) await store.deliver(created.value.trigger.id, created.value.secret, { payload });
    const log = store.log(created.value.trigger.id);
    if (!log.ok) throw log.error;
    expect(log.value.map((entry) => entry.payloadPreview)).toEqual(["5", "4", "3"]);
    const limited = store.log(created.value.trigger.id, 1);
    expect(limited.ok && limited.value.map((entry) => entry.payloadPreview)).toEqual(["5"]);
  });

  test("ogranicza fragment ładunku w dzienniku do 200 znaków", async () => {
    const store = makeStore();
    const created = store.create({ name: "preview", prompt: "x" });
    if (!created.ok) throw created.error;
    const result = await store.deliver(created.value.trigger.id, created.value.secret, { payload: "a".repeat(500) });
    expect(result.ok && result.value.payloadPreview).toHaveLength(200);
  });
});

describe("obsługa webhooków", () => {
  test("extractTriggerId i readSecret", () => {
    expect(extractTriggerId("/hooks/trg-1", "/hooks")).toBe("trg-1");
    expect(extractTriggerId("/other/trg-1", "/hooks")).toBeUndefined();
    expect(extractTriggerId("/hooks/a/b", "/hooks")).toBeUndefined();
    expect(readSecret(new Request("http://localhost/", { headers: { authorization: "Bearer abc " } }))).toBe("abc");
    expect(readSecret(new Request("http://localhost/", { headers: { [SECRET_HEADER]: " s " } }))).toBe("s");
    expect(readSecret(new Request("http://localhost/"))).toBe("");
  });

  test("mapuje wyniki magazynu na statusy HTTP", async () => {
    const config = resolveTriggerConfig({ DANACO_TRIGGER_PAYLOAD_MAX: "8" });
    const store = new TriggerStore({ config, random: counterRandom() });
    const created = store.create({ name: "http", prompt: "x" });
    if (!created.ok) throw created.error;
    const handler = createWebhookHandler(store, config);
    const path = "/hooks/" + created.value.trigger.id;
    expect((await handler(hook(path, created.value.secret, "ok"), "10.0.0.2")).status).toBe(202);
    expect((await handler(hook(path, "wrong"))).status).toBe(401);
    expect((await handler(hook("/hooks/trg-none", "x"))).status).toBe(404);
    expect((await handler(hook("/elsewhere", "x"))).status).toBe(404);
    expect((await handler(hook(path, created.value.secret, "", "GET"))).status).toBe(405);
    expect((await handler(hook(path, created.value.secret, "123456789"))).status).toBe(413);
    const accepted = await handler(hook(path, created.value.secret, "ok"));
    expect(await accepted.json()).toMatchObject({ status: "accepted" });
  });

  test("zwraca 502 przy błędzie wykonawcy", async () => {
    const config = resolveTriggerConfig({});
    const store = new TriggerStore({
      config,
      random: counterRandom(),
      dispatcher: async () => {
        throw new Error("down");
      },
    });
    const created = store.create({ name: "bad-gateway", prompt: "x" });
    if (!created.ok) throw created.error;
    const handler = createWebhookHandler(store, config);
    expect((await handler(hook("/hooks/" + created.value.trigger.id, created.value.secret))).status).toBe(502);
  });

  test("moduł wiąże nasłuch przez wskazaną funkcję wiążącą", () => {
    const module = createTriggerModule({ DANACO_TRIGGER_LISTEN_ADDRESS: "0.0.0.0", DANACO_TRIGGER_LISTEN_PORT: "9000" });
    let received: ListenerOptions | undefined;
    let stopped = false;
    const binding = module.listen((options) => {
      received = options;
      return {
        port: options.port,
        stop: () => {
          stopped = true;
        },
      };
    });
    expect(received?.hostname).toBe("0.0.0.0");
    expect(received?.port).toBe(9000);
    expect(received?.handler).toBe(module.handler);
    binding.stop();
    expect(stopped).toBe(true);
  });

  test("domyślne wiązanie obsługuje zgłoszenie przez sieć", async () => {
    const events: TriggerEvent[] = [];
    const module = createTriggerModule({ DANACO_TRIGGER_LISTEN_PORT: "0" }, { dispatcher: async (event) => void events.push(event) });
    const created = module.store.create({ name: "network", prompt: "x" });
    if (!created.ok) throw created.error;
    const binding = module.listen(bunListenerBinder);
    try {
      const response = await fetch("http://127.0.0.1:" + binding.port + "/hooks/" + created.value.trigger.id, {
        method: "POST",
        headers: { authorization: "Bearer " + created.value.secret },
        body: "payload",
      });
      expect(response.status).toBe(202);
      expect(events[0]?.payload).toBe("payload");
      expect(events[0]?.source).toBeDefined();
    } finally {
      await binding.stop();
    }
  });
});

describe("narzędzie RemoteTrigger", () => {
  test("rejestruje się w rejestrze narzędzi i waliduje wejście", async () => {
    const module = createTriggerModule({});
    const registry = new ToolRegistry();
    expect(registry.register(module.tool).ok).toBe(true);
    expect(registry.names()).toEqual([REMOTE_TRIGGER]);
    const invalid = await registry.call(REMOTE_TRIGGER, { action: "explode" }, makeContext());
    expect(!invalid.ok && invalid.error.code).toBe("invalid_argument");
    const unknownField = await registry.call(REMOTE_TRIGGER, { action: "list", extra: 1 }, makeContext());
    expect(!unknownField.ok && unknownField.error.code).toBe("invalid_argument");
  });

  test("obsługuje pełny cykl: create, list, log, delete", async () => {
    const module = createTriggerModule({}, { random: counterRandom() });
    const registry = new ToolRegistry();
    registry.register(module.tool);
    const context = makeContext();

    const created = await registry.call(REMOTE_TRIGGER, { action: "create", name: "cycle", prompt: "Inspect the payload" }, context);
    if (!created.ok) throw created.error;
    const data = created.value.data as { trigger: { id: string }; url: string; secret: string };
    expect(data.url).toBe("http://127.0.0.1:18490/hooks/" + data.trigger.id);
    expect(created.value.text).toContain(data.secret);

    const listed = await registry.call(REMOTE_TRIGGER, { action: "list" }, context);
    expect(listed.ok && (listed.value.data as { triggers: unknown[] }).triggers).toHaveLength(1);

    await module.handler(hook("/hooks/" + data.trigger.id, data.secret, "event"));
    const logged = await registry.call(REMOTE_TRIGGER, { action: "log", id: data.trigger.id, limit: 5 }, context);
    expect(logged.ok && (logged.value.data as { entries: { outcome: string }[] }).entries[0]?.outcome).toBe("accepted");

    const deleted = await registry.call(REMOTE_TRIGGER, { action: "delete", id: data.trigger.id }, context);
    expect(deleted.ok && deleted.value.text).toContain("deleted");
    const empty = await registry.call(REMOTE_TRIGGER, { action: "list" }, context);
    expect(empty.ok && empty.value.text).toBe("No triggers are defined.");
  });

  test("zgłasza błędy pól wymaganych, nieznanego wyzwalacza i powtórzonej nazwy", async () => {
    const module = createTriggerModule({}, { random: counterRandom() });
    const registry = new ToolRegistry();
    registry.register(module.tool);
    const context = makeContext();
    const missing = await registry.call(REMOTE_TRIGGER, { action: "create", name: "only-name" }, context);
    expect(!missing.ok && missing.error.code).toBe("invalid_argument");
    const unknownLog = await registry.call(REMOTE_TRIGGER, { action: "log", id: "trg-none" }, context);
    expect(!unknownLog.ok && unknownLog.error.code).toBe("not_found");
    const unknownDelete = await registry.call(REMOTE_TRIGGER, { action: "delete", id: "trg-none" }, context);
    expect(!unknownDelete.ok && unknownDelete.error.code).toBe("not_found");
    await registry.call(REMOTE_TRIGGER, { action: "create", name: "dup", prompt: "x" }, context);
    const duplicate = await registry.call(REMOTE_TRIGGER, { action: "create", name: "dup", prompt: "y" }, context);
    expect(!duplicate.ok && duplicate.error.code).toBe("duplicate_name");
  });

  test("respektuje odmowę i pytanie bramki uprawnień dla działań modyfikujących", async () => {
    const module = createTriggerModule({});
    const registry = new ToolRegistry();
    registry.register(module.tool);
    const denied = await registry.call(REMOTE_TRIGGER, { action: "create", name: "n", prompt: "p" }, makeContext({ behavior: "deny", reason: "policy" }));
    expect(!denied.ok && denied.error.code).toBe("permission_denied");
    const asked = await registry.call(REMOTE_TRIGGER, { action: "delete", id: "trg-1" }, makeContext({ behavior: "ask" }));
    expect(!asked.ok && asked.error.code).toBe("permission_required");
    expect(module.store.list()).toHaveLength(0);
    const listed = await registry.call(REMOTE_TRIGGER, { action: "list" }, makeContext({ behavior: "deny" }));
    expect(listed.ok).toBe(true);
  });
});

/*
 * Copyright (c) 2026 Danaco Official (Danaco Holding Group Sp. z o.o.). Wszelkie prawa zastrzeżone.
 * Oprogramowanie objęte licencją własnościową; kopiowanie, modyfikowanie i rozpowszechnianie
 * bez pisemnej zgody Danaco Official jest zabronione.
 * Wsparcie: support@danaco-group.pl
 * Koniec pliku: trigger.test
 */
