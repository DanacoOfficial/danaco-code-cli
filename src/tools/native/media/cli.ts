#!/usr/bin/env bun
// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: cli (sektor narzędzi natywnych mediów Danaco Code).
// Odpowiedzialność: moduł udostępnia interfejs wiersza poleceń narzędzi mediów; przetwarza
//   argumenty, buduje wejście narzędzia odczytu albo interakcji głosowej, uruchamia je oraz
//   zapisuje wynik na wyjście, zwracając kod zakończenia odpowiedni dla sukcesu, błędu polecenia
//   albo błędnego użycia.
// Zależności: komponenty wykonawcze i rejestr narzędzi z sektora rdzenia, definicje narzędzi
//   `mediaRead` i `mediaVoice`, port agenta głosowego, ustawienia obszaru oraz moduł `node:path`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { resolve } from "node:path";
import { Executor, ToolRegistry, errorText } from "../core/index.ts";
import type { DeliveryChannel, DeliveryEvent, EnvSource, ResultEvent } from "../core/index.ts";
import { mediaRead } from "./read.ts";
import type { VoiceAgentPort } from "./ports.ts";
import { AREA, SERVICES } from "./settings.ts";
import { mediaVoice } from "./voice.ts";

/** Stała dotyczy: tekst pomocy użycia wypisywany po żądaniu pomocy albo po błędnym użyciu polecenia. */
const USAGE = [
  "Użycie: bun native/media/cli.ts [opcje] <polecenie> [argument]",
  "",
  "  info | ocr | image | audio | video PLIK   odczyt pliku narzędziem MediaRead",
  "  listen PLIK                               dyktowanie z pliku dźwiękowego",
  "  speak TEKST                               odczyt tekstu do pliku WAV; „-” czyta tekst ze standardowego wejścia",
  "  talk PLIK --reply TEKST                   tura rozmowy: wypowiedź z pliku, odpowiedź agenta z opcji --reply",
  "  voices | status | stop                    głosy, stan sesji głosowych, zatrzymanie",
  "",
  "Opcje: --session KATALOG, --voice ID, --rate N, --languages pol,eng, --layout UKŁAD, --pages 1-3, --dpi N,",
  "       --interval N, --max-frames N, --start N, --end N, --target input|send, --reply TEKST, --max-chars N, --no-cache.",
  "Sesję wskazuje --session albo zmienna DANACO_SESSION. Polecenia listen, talk i stop wymagają terminala Operatora.",
].join("\n");

/** Stała dotyczy: polecenia odczytu plików kierowane do narzędzia odczytu mediów. */
const READ_COMMANDS: readonly string[] = ["info", "ocr", "image", "audio", "video"];
/** Stała dotyczy: polecenia interakcji głosowej kierowane do narzędzia głosowego. */
const VOICE_COMMANDS: readonly string[] = ["listen", "speak", "talk", "voices", "status", "stop"];
/** Stała dotyczy: polecenia wymagające terminala Operatora. */
const OPERATOR_COMMANDS: readonly string[] = ["listen", "talk", "stop"];
/** Opcja wiersza poleceń i parametr narzędzia, do którego trafia jej wartość. */
const VALUE_OPTIONS: Record<string, string> = {
  "--session": "session", "--voice": "voice", "--rate": "rate", "--languages": "languages", "--layout": "layout", "--pages": "pages", "--dpi": "dpi",
  "--interval": "interval_s", "--max-frames": "max_frames", "--start": "start_s", "--end": "end_s", "--target": "target", "--reply": "reply", "--max-chars": "max_chars",
};
/** Nazwy parametrów narzędzia, których wartości są interpretowane jako liczby. */
const NUMERIC: readonly string[] = ["rate", "dpi", "interval_s", "max_frames", "start_s", "end_s", "max_chars"];
/** Stała dotyczy: limit liczby znaków wyniku zwracanego przez interfejs wiersza poleceń. */
const CLI_LIMIT = 200_000;

/**
 * Typ dotyczy: kanały wejścia i wyjścia interfejsu wiersza poleceń. Pola udostępniają zmienne środowiskowe,
 * znacznik trybu interaktywnego, zapis na wyjście standardowe i diagnostyczne, odczyt wejścia
 * standardowego oraz opcjonalny zestaw interfejsów podstawianych w miejsce domyślnych.
 */
interface CliIo {
  env: EnvSource;
  interactive: boolean;
  out(text: string): void;
  err(text: string): void;
  input(): Promise<string>;
  /** Pole dotyczy: interfejsy podstawiane w miejsce domyślnych. */
  services?: Record<string, unknown>;
}

/**
 * Typ dotyczy: wynik przetworzenia argumentów wiersza poleceń. Pola zawierają nazwę polecenia, argumenty
 * pozycyjne, wartości opcji, znacznik użycia pamięci podręcznej oraz znacznik żądania pomocy.
 */
interface Parsed {
  command: string;
  args: string[];
  options: Record<string, string>;
  cache: boolean;
  help: boolean;
}

/** Klasa dotyczy: błąd błędnego użycia interfejsu wiersza poleceń, skutkujący kodem zakończenia użycia. */
class UsageError extends Error {}

/**
 * Przetwarza argumenty wiersza poleceń na ustrukturyzowany opis polecenia, opcji i argumentów.
 *
 * @param argv Lista argumentów wiersza poleceń bez nazwy programu.
 * @returns Ustrukturyzowany wynik przetworzenia argumentów.
 * @throws UsageError, gdy opcja jest nieznana, brakuje jej wartości albo polecenie jest nieznane.
 */
function parse(argv: readonly string[]): Parsed {
  const parsed: Parsed = { command: "", args: [], options: {}, cache: true, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const word = argv[index] ?? "";
    const option = VALUE_OPTIONS[word];
    if (word === "--help" || word === "-h") parsed.help = true;
    else if (word === "--no-cache") parsed.cache = false;
    else if (option !== undefined) {
      const value = argv[index + 1];
      if (value === undefined) throw new UsageError("Opcja " + word + " wymaga wartości.");
      parsed.options[option] = value;
      index += 1;
    } else if (word.startsWith("--")) throw new UsageError("Nieznana opcja " + word + ".");
    else if (parsed.command === "") parsed.command = word;
    else parsed.args.push(word);
  }
  const known = READ_COMMANDS.includes(parsed.command) || VOICE_COMMANDS.includes(parsed.command);
  if (!parsed.help && !known) throw new UsageError(parsed.command === "" ? "Brak polecenia." : "Nieznane polecenie " + parsed.command + ".");
  return parsed;
}

/**
 * Przekształca wartość opcji na typ oczekiwany przez parametr narzędzia.
 *
 * @param name Nazwa parametru narzędzia.
 * @param value Surowa wartość opcji z wiersza poleceń.
 * @returns Wartość liczbowa, lista języków albo wartość tekstowa, zależnie od parametru.
 */
function optionValue(name: string, value: string): unknown {
  if (NUMERIC.includes(name)) return Number(value);
  return name === "languages" ? value.split(",") : value;
}

/**
 * Buduje wejście narzędzia na podstawie przetworzonych argumentów wiersza poleceń.
 *
 * @param parsed Ustrukturyzowany wynik przetworzenia argumentów.
 * @param io Kanały wejścia i wyjścia, wykorzystywane do odczytu tekstu z wejścia standardowego.
 * @returns Mapa parametrów wejściowych narzędzia.
 * @throws UsageError, gdy polecenie wymaga ścieżki pliku albo odpowiedzi agenta, których nie podano.
 */
async function toolInput(parsed: Parsed, io: CliIo): Promise<Record<string, unknown>> {
  const input: Record<string, unknown> = { action: parsed.command, max_chars: CLI_LIMIT };
  for (const [name, value] of Object.entries(parsed.options)) if (name !== "session" && name !== "reply") input[name] = optionValue(name, value);
  const argument = parsed.args.join(" ");
  const takesFile = READ_COMMANDS.includes(parsed.command) || parsed.command === "listen" || parsed.command === "talk";
  if (takesFile && argument === "") throw new UsageError("Polecenie " + parsed.command + " wymaga ścieżki pliku.");
  if (takesFile) input["file_path"] = resolve(argument);
  if (READ_COMMANDS.includes(parsed.command) && !parsed.cache) input["cache"] = false;
  if (parsed.command === "speak") input["text"] = argument === "-" ? (await io.input()).trim() : argument;
  if (parsed.command === "talk" && parsed.options["reply"] === undefined) throw new UsageError("Polecenie talk w konsoli wymaga opcji --reply z odpowiedzią agenta.");
  return input;
}

/**
 * Tworzy port agenta głosowego dla trybu wiersza poleceń: wiadomość agenta trafia na wyjście,
 * a odpowiedzią agenta jest wartość opcji odpowiedzi.
 *
 * @param parsed Ustrukturyzowany wynik przetworzenia argumentów.
 * @param io Kanały wejścia i wyjścia wykorzystywane do zapisu wiadomości.
 * @returns Port agenta głosowego obsługujący pojedynczą turę rozmowy.
 */
function consoleAgent(parsed: Parsed, io: CliIo): VoiceAgentPort {
  const reply = parsed.options["reply"] ?? "";
  return {
    message: async (text) => io.out("[wiadomość Operatora] " + text),
    reply: async () => reply,
    lastReply: () => (reply === "" ? null : reply),
  };
}

/**
 * Uruchamia przetworzone polecenie: tworzy rejestr narzędzi i komponent wykonawczy, przekazuje
 * wejście, oczekuje na wynik oraz zapisuje go na odpowiedni kanał wyjścia.
 *
 * @param parsed Ustrukturyzowany wynik przetworzenia argumentów.
 * @param io Kanały wejścia i wyjścia oraz zmienne środowiskowe.
 * @returns Kod zakończenia: zero po sukcesie albo jeden po błędzie polecenia.
 * @throws UsageError, gdy polecenie wymaga terminala Operatora, a tryb nie jest interaktywny.
 */
async function execute(parsed: Parsed, io: CliIo): Promise<number> {
  const operator = OPERATOR_COMMANDS.includes(parsed.command);
  if (operator && !io.interactive) throw new UsageError("Polecenie " + parsed.command + " wymaga terminala Operatora.");
  const input = await toolInput(parsed, io);
  const env: EnvSource = { ...io.env };
  if (parsed.options["session"] !== undefined) env["DANACO_SESSION"] = resolve(parsed.options["session"]);
  const registry = new ToolRegistry();
  registry.registerAll(AREA, [mediaRead, mediaVoice]);
  let settle: (event: ResultEvent) => void = () => undefined;
  const finished = new Promise<ResultEvent>((done) => (settle = done));
  const channel: DeliveryChannel = { deliver: (event: DeliveryEvent) => (event.type === "result" ? settle(event) : undefined) };
  const executor = new Executor({ registry, env, cwd: process.cwd(), channel, services: { [SERVICES.agent]: consoleAgent(parsed, io), ...(io.services ?? {}) } });
  try {
    const receipt = executor.submit(READ_COMMANDS.includes(parsed.command) ? "MediaRead" : "MediaVoice", input, operator ? { role: "operator" } : {});
    if (!receipt.accepted) {
      io.err(receipt.text);
      return 1;
    }
    const event = await finished;
    (event.isError ? io.err : io.out)(event.text);
    return event.isError ? 1 : 0;
  } finally {
    await executor.shutdown();
  }
}

/**
 * Punkt wejścia interfejsu wiersza poleceń: przetwarza argumenty, wypisuje pomoc albo wykonuje
 * polecenie, przechwytując błędy użycia i błędy wykonania.
 *
 * @param argv Lista argumentów wiersza poleceń bez nazwy programu.
 * @param io Kanały wejścia i wyjścia oraz zmienne środowiskowe.
 * @returns Kod zakończenia: zero po sukcesie, jeden po błędzie polecenia, dwa po błędnym użyciu.
 */
async function main(argv: readonly string[], io: CliIo): Promise<number> {
  try {
    const parsed = parse(argv);
    if (parsed.help) {
      io.out(USAGE);
      return 0;
    }
    return await execute(parsed, io);
  } catch (failure) {
    if (failure instanceof UsageError) {
      io.err(failure.message + "\n" + USAGE);
      return 2;
    }
    io.err(errorText(failure));
    return 1;
  }
}

/**
 * Tworzy zestaw kanałów wejścia i wyjścia oparty na standardowych strumieniach procesu.
 *
 * @returns Kanały wejścia i wyjścia procesu wraz z wykryciem trybu interaktywnego.
 */
function processIo(): CliIo {
  return {
    env: process.env,
    interactive: (process.stdin.isTTY === true || process.stdout.isTTY === true || process.stderr.isTTY === true),
    out: (text) => void process.stdout.write(text + "\n"),
    err: (text) => void process.stderr.write(text + "\n"),
    input: () => Bun.stdin.text(),
  };
}

if (import.meta.main) process.exit(await main(process.argv.slice(2), processIo()));

export { USAGE, main, parse };
export type { CliIo };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
