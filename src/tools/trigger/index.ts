// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
/**
 * Moduł: trigger
 *
 * Odpowiedzialność: moduł stanowi publiczny punkt wejścia podsystemu wyzwalaczy zdalnych. Eksportuje
 * definicję narzędzia RemoteTrigger, magazyn wyzwalaczy, obsługę żądań webhooków, konfigurowalne wiązanie
 * nasłuchu oraz funkcję {@link createTriggerModule}, która składa te elementy w komplet gotowy do rejestracji.
 *
 * Zależności: trigger/keys, trigger/store, trigger/webhook, trigger/remote-trigger-tool.
 *
 * Autor: Danaco Official — Danaco Agent
 * Wersja: 1.1.0
 * Licencja: Licencja własnościowa Danaco Official; szczegóły w pliku LICENSE produktu.
 */

import type { EnvSource } from "../../config/index.ts";
import type { Clock, RandomBytes } from "../../shared/index.ts";
import type { ToolDefinition } from "../tool.ts";
import { resolveTriggerConfig } from "./keys.ts";
import type { TriggerConfig } from "./keys.ts";
import { createRemoteTriggerTool } from "./remote-trigger-tool.ts";
import { TriggerStore } from "./store.ts";
import type { TriggerDispatcher } from "./store.ts";
import { createWebhookHandler, startWebhookListener } from "./webhook.ts";
import type { ListenerBinder, ListenerBinding, WebhookHandler } from "./webhook.ts";

/**
 * Opcje składania modułu wyzwalaczy zdalnych.
 */
interface TriggerModuleOptions {
  /** Wykonawca zaakceptowanych zgłoszeń; przy braku zgłoszenia są wyłącznie zapisywane w dzienniku. */
  readonly dispatcher?: TriggerDispatcher;
  /** Źródło czasu; domyślnie zegar systemowy. */
  readonly clock?: Clock;
  /** Źródło losowości identyfikatorów i sekretów; domyślnie generator kryptograficzny. */
  readonly random?: RandomBytes;
}

/**
 * Komplet elementów podsystemu wyzwalaczy zdalnych.
 */
interface TriggerModule {
  /** Rozwiązana konfiguracja DANACO_TRIGGER_*. */
  readonly config: TriggerConfig;
  /** Magazyn wyzwalaczy i dziennika uruchomień. */
  readonly store: TriggerStore;
  /** Definicja narzędzia RemoteTrigger gotowa do rejestracji. */
  readonly tool: ToolDefinition;
  /** Obsługa żądań webhooków do osadzenia w dowolnym odbiorniku HTTP. */
  readonly handler: WebhookHandler;
  /**
   * Uruchamia nasłuch webhooków zgodnie z konfiguracją.
   *
   * @param binder Funkcja wiążąca nasłuch; domyślnie serwer HTTP środowiska Bun.
   * @returns Aktywne wiązanie, które należy zatrzymać przy zamykaniu procesu.
   */
  listen(binder?: ListenerBinder): ListenerBinding;
}

/**
 * Składa moduł wyzwalaczy zdalnych: konfigurację, magazyn, narzędzie i obsługę webhooków.
 *
 * Funkcja nie wiąże żadnego gniazda; nasłuch rozpoczyna dopiero wywołanie metody `listen`.
 *
 * @param env Mapa zmiennych środowiskowych, z której odczytywane są zmienne DANACO_TRIGGER_*.
 * @param options Wykonawca zgłoszeń, zegar i źródło losowości.
 * @returns Komplet elementów modułu.
 */
function createTriggerModule(env: EnvSource, options: TriggerModuleOptions = {}): TriggerModule {
  const config = resolveTriggerConfig(env);
  const store = new TriggerStore({ config, ...options });
  const handler = createWebhookHandler(store, config);
  return {
    config,
    store,
    tool: createRemoteTriggerTool(store),
    handler,
    listen: (binder) => startWebhookListener(handler, config, binder),
  };
}

export { createTriggerModule };
export type { TriggerModule, TriggerModuleOptions };
export { TRIGGER, normalizePath, resolveTriggerConfig } from "./keys.ts";
export type { TriggerConfig } from "./keys.ts";
export { ACTIONS, REMOTE_TRIGGER, createRemoteTriggerTool, webhookUrl } from "./remote-trigger-tool.ts";
export type { TriggerAction } from "./remote-trigger-tool.ts";
export { RUN_ID_PREFIX, TRIGGER_ID_PREFIX, TriggerStore } from "./store.ts";
export type {
  CreatedTrigger,
  Delivery,
  NewTrigger,
  RunLogEntry,
  RunOutcome,
  TriggerDefinition,
  TriggerDispatcher,
  TriggerEvent,
  TriggerStoreOptions,
} from "./store.ts";
export { SECRET_HEADER, bunListenerBinder, createWebhookHandler, extractTriggerId, readSecret, startWebhookListener } from "./webhook.ts";
export type { ListenerBinder, ListenerBinding, ListenerOptions, WebhookHandler } from "./webhook.ts";

/*
 * Copyright (c) 2026 Danaco Official (Danaco Holding Group Sp. z o.o.). Wszelkie prawa zastrzeżone.
 * Oprogramowanie objęte licencją własnościową; kopiowanie, modyfikowanie i rozpowszechnianie
 * bez pisemnej zgody Danaco Official jest zabronione.
 * Wsparcie: support@danaco-group.pl
 * Koniec pliku: trigger
 */

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
