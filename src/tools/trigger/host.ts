// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
/**
 * ============================================================================
 *  Danaco Code — gospodarz wyzwalaczy zdalnych sesji
 * ----------------------------------------------------------------------------
 *  Moduł:          trigger/host
 *  Odpowiedzialność:
 *                  Składa moduł wyzwalaczy zdalnych z wykonawcą zgłoszeń
 *                  dostarczonym przez sesję i uruchamia odbiornik webhooków
 *                  dopiero przy utworzeniu pierwszego wyzwalacza, aby sesja
 *                  bez wyzwalaczy nie zajmowała portu. Sesja bez wykonawcy
 *                  odrzuca utworzenie wyzwalacza kodem trigger_unavailable,
 *                  ponieważ zgłoszenia nie miałyby kto wykonać.
 *  Zależności:     tool (ToolDefinition, ToolError), trigger/index
 *                  (createTriggerModule), trigger/webhook (ListenerBinder).
 *  Autor:          Danaco Official — Danaco Agent
 *  Wersja:         1.1.0
 *  Licencja:       własnościowa (© Danaco Holding Group Sp. z o.o.)
 * ============================================================================
 */

import type { EnvSource } from "../../config/index.ts";
import type { Clock, RandomBytes } from "../../shared/index.ts";
import { ToolError } from "../tool.ts";
import type { ToolDefinition, ToolResult } from "../tool.ts";
import { createTriggerModule } from "./index.ts";
import type { TriggerModule } from "./index.ts";
import type { TriggerDispatcher } from "./store.ts";
import type { ListenerBinder, ListenerBinding } from "./webhook.ts";

/** Opcje składania gospodarza wyzwalaczy. */
interface TriggerHostOptions {
  /** Wykonawca zaakceptowanych zgłoszeń; jego brak oznacza sesję niezdolną do wykonania wyzwalaczy. */
  readonly dispatcher?: TriggerDispatcher;
  /** Funkcja wiążąca nasłuch; domyślnie serwer HTTP środowiska Bun. */
  readonly binder?: ListenerBinder;
  /** Źródło czasu; domyślnie zegar systemowy. */
  readonly clock?: Clock;
  /** Źródło losowości identyfikatorów i sekretów; domyślnie generator kryptograficzny. */
  readonly random?: RandomBytes;
}

/** Gospodarz wyzwalaczy zdalnych jednej sesji. */
interface TriggerHost {
  /** Moduł wyzwalaczy: konfiguracja, magazyn i obsługa webhooków. */
  readonly module: TriggerModule;
  /** Definicja narzędzia RemoteTrigger powiązana z gospodarzem. */
  readonly tool: ToolDefinition;
  /** Wskazuje, czy sesja potrafi wykonać zgłoszenia wyzwalaczy. */
  readonly available: boolean;
  /** Port odbiornika webhooków albo `undefined`, gdy odbiornik nie nasłuchuje. */
  port(): number | undefined;
  /** Zatrzymuje odbiornik webhooków; wywołanie bez aktywnego odbiornika nie ma skutku. */
  stop(): Promise<void>;
}

/**
 * Składa gospodarza wyzwalaczy zdalnych sesji.
 *
 * Odbiornik webhooków jest wiązany przy pierwszym działaniu `create`. Niepowodzenie wiązania, na
 * przykład zajęty port, kończy działanie błędem `listener_unavailable` bez tworzenia wyzwalacza.
 *
 * @param env     Mapa zmiennych środowiskowych z konfiguracją DANACO_TRIGGER_*.
 * @param options Wykonawca zgłoszeń, wiązanie nasłuchu, zegar i źródło losowości.
 * @returns       Gospodarz z gotową definicją narzędzia.
 */
function createTriggerHost(env: EnvSource, options: TriggerHostOptions = {}): TriggerHost {
  const { binder, ...moduleOptions } = options;
  const module = createTriggerModule(env, moduleOptions);
  const available = options.dispatcher !== undefined;
  let binding: ListenerBinding | undefined;

  const ensureListening = (): void => {
    if (binding !== undefined) return;
    try {
      binding = module.listen(binder);
    } catch (failure) {
      const detail = failure instanceof Error ? failure.message : String(failure);
      throw new ToolError("listener_unavailable", "The webhook listener could not be started: " + detail, "Change DANACO_TRIGGER_LISTEN_PORT or free the port.");
    }
  };

  const tool: ToolDefinition = {
    ...module.tool,
    async run(input, context): Promise<ToolResult> {
      if (input["action"] === "create") {
        if (!available) throw new ToolError("trigger_unavailable", "This session cannot execute remote triggers.", "Use the service mode of Code CLI.");
        ensureListening();
      }
      return module.tool.run(input, context);
    },
  };

  return {
    module,
    tool,
    available,
    port: () => binding?.port,
    async stop(): Promise<void> {
      const active = binding;
      binding = undefined;
      await active?.stop();
    },
  };
}

export { createTriggerHost };
export type { TriggerHost, TriggerHostOptions };

/**
 * ============================================================================
 *  (c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.].
 *  Wszelkie prawa zastrzeżone. Oprogramowanie własnościowe i poufne.
 *  Wsparcie: support@danaco-group.pl
 *  Danaco Code 1.1.0 — koniec pliku.
 * ============================================================================
 */

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
