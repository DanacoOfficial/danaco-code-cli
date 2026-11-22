// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: ssh-session/selector (sektor pracy przez SSH Danaco Code CLI).
// Odpowiedzialność: moduł obsługuje w protokole usługi wybór trybu pracy i hosta przez aplikację okienkową. Pole
//   `execution` żądania `initialize` wskazuje tryb (`local` albo `ssh`) oraz, dla `ssh`, host i katalog roboczy na
//   hoście; żądanie `list_ssh_hosts` zwraca hosty z konfiguracji SSH użytkownika. Po wyborze trybu `ssh` moduł
//   kończy lokalną pętlę usługi i przekazuje resztę wejścia kanałowi do hosta.
// Zależności: moduły ssh-session/config-hosts i ssh-session/relay.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { listConfiguredHosts } from "./config-hosts.ts";
import { splitLines } from "./relay.ts";
import type { RelayInput } from "./relay.ts";

/**
 * Interfejs opisuje pole `execution` żądania sterującego `initialize` w protokole usługi. Tryb `local` utrzymuje sesję
 * na tym urządzeniu, a tryb `ssh` przenosi całą sesję na host użytkownika wskazany nazwą wpisu z konfiguracji SSH albo
 * adresem użytkownik@adres[:port]; pole `directory` wskazuje katalog roboczy na hoście.
 */
interface ExecutionField {
  mode: "local" | "ssh";
  host?: string;
  directory?: string;
}

/** Interfejs opisuje żądanie sterujące `list_ssh_hosts`, na które usługa odpowiada polem `hosts` z wpisami `alias`, `hostName`, `user` i `port`. */
interface ListSshHostsRequest {
  subtype: "list_ssh_hosts";
}

/** Interfejs opisuje wybór trybu pracy zgłoszony przez aplikację w polu `execution` żądania `initialize`. */
interface ExecutionSelection {
  readonly mode: "local" | "ssh";
  readonly host: string | undefined;
  readonly directory: string | undefined;
}

/** Interfejs opisuje przekazanie sesji hostowi: wybór, żądanie inicjalizacji bez pola `execution` i reszta wejścia. */
interface Handover {
  readonly selection: ExecutionSelection;
  readonly initializeLine: string;
  readonly remaining: AsyncIterable<string>;
}

/** Interfejs opisuje selektor trybu: wejście dla lokalnej pętli usługi i przekazanie sesji, jeśli aplikacja wybrała host. */
interface ExecutionSelector {
  readonly input: AsyncIterable<string>;
  handover(): Handover | undefined;
}

/** Interfejs opisuje zależności selektora: zapis wierszy do aplikacji i katalog domowy użytkownika. */
interface SelectorDeps {
  write(text: string): void;
  home: string;
}

type Row = Record<string, unknown>;

/**
 * Odczytuje wybór trybu z pola `execution`.
 *
 * @param value Wartość pola `execution` żądania `initialize`.
 * @returns Wybór trybu albo `undefined`, gdy pole ma niepoprawną postać.
 */
function parseExecution(value: unknown): ExecutionSelection | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const record = value as Row;
  const mode = record["mode"];
  if (mode !== "local" && mode !== "ssh") return undefined;
  const host = typeof record["host"] === "string" && record["host"].trim() !== "" ? record["host"].trim() : undefined;
  const directory = typeof record["directory"] === "string" && record["directory"].trim() !== "" ? record["directory"].trim() : undefined;
  return { mode, host, directory };
}

/**
 * Buduje odpowiedź sterującą z błędem albo powodzeniem.
 *
 * @param requestId Identyfikator żądania.
 * @param error Komunikat błędu albo `undefined` dla powodzenia.
 * @param response Ładunek odpowiedzi dla powodzenia.
 * @returns Wiersz JSON bez znaku nowej linii.
 */
function controlAnswer(requestId: string, error: string | undefined, response: Row = {}): string {
  return JSON.stringify({
    type: "control_response",
    response: error === undefined ? { subtype: "success", request_id: requestId, response } : { subtype: "error", request_id: requestId, error },
  });
}

/**
 * Tworzy selektor trybu pracy nad wejściem aplikacji.
 *
 * Wiersze, które nie dotyczą wyboru trybu, trafiają do lokalnej pętli usługi bez zmian. Żądanie `initialize` z wyborem
 * `ssh` kończy wejście lokalnej pętli i zapisuje przekazanie sesji hostowi.
 *
 * @param source Wejście aplikacji.
 * @param deps Zależności selektora.
 * @returns Selektor z wejściem dla lokalnej pętli usługi.
 */
function createExecutionSelector(source: RelayInput, deps: SelectorDeps): ExecutionSelector {
  const iterator = splitLines(source)[Symbol.asyncIterator]();
  let taken: Handover | undefined;
  async function* input(): AsyncGenerator<string> {
    for (;;) {
      const next = await iterator.next();
      if (next.done === true) return;
      const line = next.value;
      if (!line.includes('"list_ssh_hosts"') && !line.includes('"execution"')) {
        yield `${line}\n`;
        continue;
      }
      let row: Row;
      try {
        row = JSON.parse(line) as Row;
      } catch {
        yield `${line}\n`;
        continue;
      }
      const request = (row["request"] ?? {}) as Row;
      const requestId = String(row["request_id"] ?? "");
      if (row["type"] === "control_request" && request["subtype"] === "list_ssh_hosts") {
        deps.write(`${controlAnswer(requestId, undefined, { hosts: listConfiguredHosts(deps.home) })}\n`);
        continue;
      }
      if (row["type"] !== "control_request" || request["subtype"] !== "initialize" || !("execution" in request)) {
        yield `${line}\n`;
        continue;
      }
      const selection = parseExecution(request["execution"]);
      if (selection === undefined) {
        deps.write(`${controlAnswer(requestId, "Pole execution musi mieć postać {\"mode\":\"local\"} albo {\"mode\":\"ssh\",\"host\":\"…\"}.")}\n`);
        continue;
      }
      if (selection.mode === "ssh" && selection.host === undefined) {
        deps.write(`${controlAnswer(requestId, "Tryb ssh wymaga pola execution.host z nazwą wpisu z konfiguracji SSH albo adresem użytkownik@adres[:port].")}\n`);
        continue;
      }
      const { execution: _removed, ...rest } = request;
      const stripped = JSON.stringify({ ...row, request: rest });
      if (selection.mode === "local") {
        yield `${stripped}\n`;
        continue;
      }
      taken = { selection, initializeLine: stripped, remaining: { [Symbol.asyncIterator]: () => iterator } };
      return;
    }
  }
  return { input: input(), handover: () => taken };
}

export { createExecutionSelector, parseExecution };
export type { ExecutionField, ListSshHostsRequest, ExecutionSelection, ExecutionSelector, Handover, SelectorDeps };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
