// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
/**
 * Moduł: trigger/store
 *
 * Odpowiedzialność: moduł implementuje magazyn wyzwalaczy zdalnych. Magazyn przechowuje definicje
 * wyzwalaczy wraz ze skrótami ich sekretów, uwierzytelnia zgłoszenia webhooków, przekazuje
 * zaakceptowane zgłoszenia do wykonawcy oraz prowadzi ograniczony dziennik uruchomień każdego wyzwalacza.
 *
 * Zależności: node:crypto (SHA-256, porównanie w stałym czasie), shared (Clock, Result, newId, isSlug),
 * tools/tool (ToolError), trigger/keys (TriggerConfig).
 *
 * Autor: Danaco Official — Danaco Agent
 * Wersja: 1.1.0
 * Licencja: Licencja własnościowa Danaco Official; szczegóły w pliku LICENSE produktu.
 */

import { createHash, timingSafeEqual } from "node:crypto";
import { err, isSlug, newId, ok, systemClock } from "../../shared/index.ts";
import type { Clock, RandomBytes, Result } from "../../shared/index.ts";
import { ToolError } from "../tool.ts";
import type { TriggerConfig } from "./keys.ts";

/** Prefiks identyfikatorów wyzwalaczy. */
const TRIGGER_ID_PREFIX = "trg-";

/** Prefiks identyfikatorów wpisów dziennika uruchomień. */
const RUN_ID_PREFIX = "run-";

/** Prefiks sekretów wyzwalaczy. */
const SECRET_PREFIX = "dts_";

/** Liczba bajtów losowych tworzących sekret wyzwalacza. */
const SECRET_BYTES = 32;

/** Największa liczba znaków fragmentu ładunku zapisywanego w dzienniku uruchomień. */
const PREVIEW_LENGTH = 200;

/** Największa długość opisu wyzwalacza w znakach. */
const DESCRIPTION_MAX = 500;

/**
 * Publiczna definicja wyzwalacza zdalnego, pozbawiona sekretu.
 */
interface TriggerDefinition {
  /** Unikalny identyfikator wyzwalacza, tworzący część adresu webhooka. */
  readonly id: string;
  /** Unikalna nazwa wyzwalacza nadana przez operatora. */
  readonly name: string;
  /** Opis przeznaczenia wyzwalacza; może być pusty. */
  readonly description: string;
  /** Polecenie przekazywane wykonawcy przy każdym zaakceptowanym zgłoszeniu. */
  readonly prompt: string;
  /** Chwila utworzenia wyzwalacza w milisekundach epoki. */
  readonly createdAt: number;
  /** Liczba zaakceptowanych zgłoszeń. */
  readonly fireCount: number;
  /** Chwila ostatniego zaakceptowanego zgłoszenia w milisekundach epoki albo `undefined`. */
  readonly lastFiredAt: number | undefined;
}

/**
 * Wynik zgłoszenia zapisany w dzienniku uruchomień: zgłoszenie zaakceptowane i przekazane,
 * odrzucone przy uwierzytelnianiu lub walidacji albo zakończone błędem wykonawcy.
 */
type RunOutcome = "accepted" | "rejected" | "failed";

/**
 * Wpis dziennika uruchomień jednego wyzwalacza.
 */
interface RunLogEntry {
  /** Unikalny identyfikator wpisu. */
  readonly id: string;
  /** Identyfikator wyzwalacza, którego dotyczy wpis. */
  readonly triggerId: string;
  /** Chwila odebrania zgłoszenia w milisekundach epoki. */
  readonly receivedAt: number;
  /** Wynik obsługi zgłoszenia. */
  readonly outcome: RunOutcome;
  /** Zwięzły opis wyniku, w tym kod przyczyny odrzucenia lub komunikat błędu wykonawcy. */
  readonly detail: string;
  /** Rozmiar ładunku w bajtach. */
  readonly payloadBytes: number;
  /** Początkowy fragment ładunku, ograniczony do stałej liczby znaków. */
  readonly payloadPreview: string;
  /** Adres nadawcy zgłoszenia, o ile został udostępniony przez odbiornik. */
  readonly source: string | undefined;
}

/**
 * Zdarzenie przekazywane wykonawcy po zaakceptowaniu zgłoszenia.
 */
interface TriggerEvent {
  /** Definicja wyzwalacza, którego dotyczy zgłoszenie. */
  readonly trigger: TriggerDefinition;
  /** Ładunek zgłoszenia w postaci tekstu. */
  readonly payload: string;
  /** Adres nadawcy zgłoszenia albo `undefined`. */
  readonly source: string | undefined;
  /** Chwila odebrania zgłoszenia w milisekundach epoki. */
  readonly receivedAt: number;
}

/**
 * Funkcja wykonawcy: realizuje działanie wyzwalacza dla zaakceptowanego zgłoszenia.
 * Odrzucenie zwróconej obietnicy jest zapisywane w dzienniku jako wynik `failed`.
 */
type TriggerDispatcher = (event: TriggerEvent) => Promise<void>;

/**
 * Dane wejściowe utworzenia wyzwalacza.
 */
interface NewTrigger {
  /** Nazwa wyzwalacza: od 1 do 64 znaków z zestawu liter, cyfr, kropki, podkreślenia i łącznika. */
  readonly name: string;
  /** Polecenie wykonywane po zgłoszeniu; niepuste i nie dłuższe niż limit konfiguracji. */
  readonly prompt: string;
  /** Opcjonalny opis, do 500 znaków. */
  readonly description?: string;
}

/**
 * Wynik utworzenia wyzwalacza: definicja oraz sekret w postaci jawnej, dostępny wyłącznie w tym wyniku.
 */
interface CreatedTrigger {
  /** Definicja utworzonego wyzwalacza. */
  readonly trigger: TriggerDefinition;
  /** Sekret uwierzytelniający zgłoszenia; magazyn przechowuje wyłącznie jego skrót. */
  readonly secret: string;
}

/**
 * Zgłoszenie dostarczone do wyzwalacza przez odbiornik webhooków.
 */
interface Delivery {
  /** Ładunek zgłoszenia w postaci tekstu. */
  readonly payload: string;
  /** Adres nadawcy zgłoszenia; pole opcjonalne. */
  readonly source?: string;
}

/**
 * Opcje budowy magazynu wyzwalaczy.
 */
interface TriggerStoreOptions {
  /** Konfiguracja limitów magazynu. */
  readonly config: TriggerConfig;
  /** Wykonawca zaakceptowanych zgłoszeń; przy braku zgłoszenia są wyłącznie zapisywane w dzienniku. */
  readonly dispatcher?: TriggerDispatcher;
  /** Źródło czasu; domyślnie zegar systemowy. */
  readonly clock?: Clock;
  /** Źródło losowości identyfikatorów i sekretów; domyślnie generator kryptograficzny. */
  readonly random?: RandomBytes;
}

/** Wewnętrzny rekord wyzwalacza wraz ze skrótem sekretu i dziennikiem. */
interface TriggerRecord {
  id: string;
  name: string;
  description: string;
  prompt: string;
  createdAt: number;
  fireCount: number;
  lastFiredAt: number | undefined;
  secretHash: Buffer;
  log: RunLogEntry[];
}

/**
 * Oblicza skrót SHA-256 sekretu.
 *
 * @param secret Sekret w postaci jawnej.
 * @returns Skrót o długości 32 bajtów.
 */
function hashSecret(secret: string): Buffer {
  return createHash("sha256").update(secret, "utf8").digest();
}

/**
 * Wylicza liczbę bajtów tekstu w kodowaniu UTF-8.
 *
 * @param text Tekst do pomiaru.
 * @returns Rozmiar tekstu w bajtach.
 */
function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

/**
 * Tworzy publiczną definicję wyzwalacza z rekordu wewnętrznego.
 *
 * @param record Rekord wewnętrzny.
 * @returns Definicja bez skrótu sekretu i bez dziennika.
 */
function toDefinition(record: TriggerRecord): TriggerDefinition {
  return {
    id: record.id,
    name: record.name,
    description: record.description,
    prompt: record.prompt,
    createdAt: record.createdAt,
    fireCount: record.fireCount,
    lastFiredAt: record.lastFiredAt,
  };
}

/**
 * Magazyn wyzwalaczy zdalnych przechowywany w pamięci procesu.
 *
 * Magazyn nie wiąże żadnego gniazda sieciowego; zgłoszenia dostarcza do niego odbiornik
 * webhooków przez metodę {@link TriggerStore.deliver}. Wszystkie metody są bezpieczne
 * w obrębie jednego wątku wykonania, ponieważ operacje na stanie nie zawierają punktów oczekiwania
 * pomiędzy odczytem a zapisem.
 */
class TriggerStore {
  readonly #config: TriggerConfig;
  readonly #dispatcher: TriggerDispatcher | undefined;
  readonly #clock: Clock;
  readonly #random: RandomBytes | undefined;
  readonly #records = new Map<string, TriggerRecord>();

  /**
   * Tworzy pusty magazyn wyzwalaczy.
   *
   * @param options Konfiguracja, wykonawca, zegar i źródło losowości.
   */
  constructor(options: TriggerStoreOptions) {
    this.#config = options.config;
    this.#dispatcher = options.dispatcher;
    this.#clock = options.clock ?? systemClock;
    this.#random = options.random;
  }

  /**
   * Tworzy wyzwalacz i generuje jego sekret.
   *
   * @param input Nazwa, polecenie i opcjonalny opis wyzwalacza.
   * @returns Definicja oraz sekret w postaci jawnej albo błąd `invalid_argument`
   *   (nieprawidłowa nazwa, puste lub zbyt długie polecenie, zbyt długi opis),
   *   `duplicate_name` (nazwa jest już użyta) lub `limit_reached` (osiągnięto największą liczbę wyzwalaczy).
   */
  create(input: NewTrigger): Result<CreatedTrigger, ToolError> {
    const invalid = this.#validate(input);
    if (invalid !== undefined) return err(invalid);
    const id = this.#nextId(TRIGGER_ID_PREFIX);
    const secret = this.#newSecret();
    const record: TriggerRecord = {
      id,
      name: input.name,
      description: input.description ?? "",
      prompt: input.prompt,
      createdAt: this.#clock.now(),
      fireCount: 0,
      lastFiredAt: undefined,
      secretHash: hashSecret(secret),
      log: [],
    };
    this.#records.set(id, record);
    return ok({ trigger: toDefinition(record), secret });
  }

  /**
   * Zwraca definicje wszystkich wyzwalaczy w kolejności utworzenia.
   *
   * @returns Lista definicji; pusta, gdy nie istnieje żaden wyzwalacz.
   */
  list(): TriggerDefinition[] {
    return [...this.#records.values()].map(toDefinition);
  }

  /**
   * Odczytuje definicję wyzwalacza.
   *
   * @param id Identyfikator wyzwalacza.
   * @returns Definicja albo `undefined`, gdy wyzwalacz nie istnieje.
   */
  get(id: string): TriggerDefinition | undefined {
    const record = this.#records.get(id);
    return record === undefined ? undefined : toDefinition(record);
  }

  /**
   * Usuwa wyzwalacz wraz z jego dziennikiem uruchomień. Po usunięciu zgłoszenia kierowane
   * do wyzwalacza są odrzucane jako nieznane.
   *
   * @param id Identyfikator wyzwalacza.
   * @returns Wartość `true`, gdy wyzwalacz istniał i został usunięty.
   */
  remove(id: string): boolean {
    return this.#records.delete(id);
  }

  /**
   * Odczytuje dziennik uruchomień wyzwalacza, od wpisu najnowszego do najstarszego.
   *
   * @param id Identyfikator wyzwalacza.
   * @param limit Największa liczba zwracanych wpisów; wartości niedodatnie i niecałkowite są ujednolicane do liczby całkowitej co najmniej 1.
   * @returns Lista wpisów albo błąd `not_found`, gdy wyzwalacz nie istnieje.
   */
  log(id: string, limit?: number): Result<RunLogEntry[], ToolError> {
    const record = this.#records.get(id);
    if (record === undefined) return err(new ToolError("not_found", "trigger " + id + " does not exist"));
    const count = limit === undefined ? record.log.length : Math.max(1, Math.floor(limit));
    return ok(record.log.slice(-count).reverse());
  }

  /**
   * Przyjmuje zgłoszenie webhooka: uwierzytelnia sekret, sprawdza rozmiar ładunku,
   * przekazuje zdarzenie wykonawcy i zapisuje wynik w dzienniku uruchomień.
   *
   * Zgłoszenia kierowane do istniejącego wyzwalacza są zapisywane w dzienniku także wtedy,
   * gdy zostały odrzucone; zgłoszenia do nieznanego identyfikatora nie są zapisywane.
   *
   * @param id Identyfikator wyzwalacza wskazany w adresie webhooka.
   * @param secret Sekret przedstawiony przez nadawcę.
   * @param delivery Ładunek i adres nadawcy.
   * @returns Wpis dziennika zaakceptowanego zgłoszenia albo błąd: `not_found` (nieznany wyzwalacz),
   *   `unauthorized` (nieprawidłowy sekret), `payload_too_large` (ładunek przekracza limit)
   *   lub `dispatch_failed` (wykonawca zakończył się błędem).
   * @remarks Efekt uboczny: zwiększa licznik zgłoszeń i dopisuje wpis do dziennika wyzwalacza.
   */
  async deliver(id: string, secret: string, delivery: Delivery): Promise<Result<RunLogEntry, ToolError>> {
    const record = this.#records.get(id);
    if (record === undefined) return err(new ToolError("not_found", "trigger " + id + " does not exist"));
    const receivedAt = this.#clock.now();
    const payloadBytes = byteLength(delivery.payload);
    const rejection = this.#authenticate(record, secret, payloadBytes);
    if (rejection !== undefined) {
      this.#append(record, this.#entry(record, delivery, receivedAt, payloadBytes, "rejected", rejection.code));
      return err(rejection);
    }
    record.fireCount += 1;
    record.lastFiredAt = receivedAt;
    const event: TriggerEvent = { trigger: toDefinition(record), payload: delivery.payload, source: delivery.source, receivedAt };
    try {
      await this.#dispatcher?.(event);
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : String(failure);
      this.#append(record, this.#entry(record, delivery, receivedAt, payloadBytes, "failed", message));
      return err(new ToolError("dispatch_failed", message));
    }
    const entry = this.#entry(record, delivery, receivedAt, payloadBytes, "accepted", "dispatched");
    this.#append(record, entry);
    return ok(entry);
  }

  #validate(input: NewTrigger): ToolError | undefined {
    if (!isSlug(input.name))
      return new ToolError("invalid_argument", "name must contain 1 to 64 characters from the set letters, digits, dot, underscore and hyphen");
    if (input.prompt.trim() === "") return new ToolError("invalid_argument", "prompt must not be empty");
    if (input.prompt.length > this.#config.promptMax)
      return new ToolError("invalid_argument", "prompt may have up to " + this.#config.promptMax + " characters");
    if ((input.description ?? "").length > DESCRIPTION_MAX)
      return new ToolError("invalid_argument", "description may have up to " + DESCRIPTION_MAX + " characters");
    for (const record of this.#records.values())
      if (record.name === input.name) return new ToolError("duplicate_name", "trigger " + input.name + " already exists");
    if (this.#records.size >= this.#config.maxTriggers)
      return new ToolError("limit_reached", "the limit of " + this.#config.maxTriggers + " triggers has been reached");
    return undefined;
  }

  #authenticate(record: TriggerRecord, secret: string, payloadBytes: number): ToolError | undefined {
    const presented = hashSecret(secret);
    if (!timingSafeEqual(presented, record.secretHash)) return new ToolError("unauthorized", "the presented secret is invalid");
    if (payloadBytes > this.#config.payloadMax)
      return new ToolError("payload_too_large", "the payload exceeds " + this.#config.payloadMax + " bytes");
    return undefined;
  }

  #entry(record: TriggerRecord, delivery: Delivery, receivedAt: number, payloadBytes: number, outcome: RunOutcome, detail: string): RunLogEntry {
    return {
      id: this.#nextId(RUN_ID_PREFIX),
      triggerId: record.id,
      receivedAt,
      outcome,
      detail,
      payloadBytes,
      payloadPreview: delivery.payload.slice(0, PREVIEW_LENGTH),
      source: delivery.source,
    };
  }

  #append(record: TriggerRecord, entry: RunLogEntry): void {
    record.log.push(entry);
    if (record.log.length > this.#config.logLimit) record.log.splice(0, record.log.length - this.#config.logLimit);
  }

  #nextId(prefix: string): string {
    return this.#random === undefined ? newId(prefix) : newId(prefix, this.#random);
  }

  #newSecret(): string {
    const bytes = (this.#random ?? ((length: number) => crypto.getRandomValues(new Uint8Array(length))))(SECRET_BYTES);
    let hex = "";
    for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
    return SECRET_PREFIX + hex;
  }
}

export { RUN_ID_PREFIX, TRIGGER_ID_PREFIX, TriggerStore };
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
};

/*
 * Copyright (c) 2026 Danaco Official (Danaco Holding Group Sp. z o.o.). Wszelkie prawa zastrzeżone.
 * Oprogramowanie objęte licencją własnościową; kopiowanie, modyfikowanie i rozpowszechnianie
 * bez pisemnej zgody Danaco Official jest zabronione.
 * Wsparcie: support@danaco-group.pl
 * Koniec pliku: trigger/store
 */

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
