#!/usr/bin/env bun
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { resolve } from "node:path";
import { Executor, ToolRegistry, errorText, launchedByTool } from "../core/index.ts";
import type { DeliveryChannel, DeliveryEvent, EnvSource, ResultEvent } from "../core/index.ts";
import { mediaRead } from "./read.ts";
import type { VoiceAgentPort } from "./ports.ts";
import { AREA, SERVICES } from "./settings.ts";
import { mediaVoice } from "./voice.ts";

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

const READ_COMMANDS: readonly string[] = ["info", "ocr", "image", "audio", "video"];
const VOICE_COMMANDS: readonly string[] = ["listen", "speak", "talk", "voices", "status", "stop"];
const OPERATOR_COMMANDS: readonly string[] = ["listen", "talk", "stop"];
/** Opcja wiersza poleceń i parametr narzędzia, do którego trafia jej wartość. */
const VALUE_OPTIONS: Record<string, string> = {
  "--session": "session", "--voice": "voice", "--rate": "rate", "--languages": "languages", "--layout": "layout", "--pages": "pages", "--dpi": "dpi",
  "--interval": "interval_s", "--max-frames": "max_frames", "--start": "start_s", "--end": "end_s", "--target": "target", "--reply": "reply", "--max-chars": "max_chars",
};
const NUMERIC: readonly string[] = ["rate", "dpi", "interval_s", "max_frames", "start_s", "end_s", "max_chars"];
const CLI_LIMIT = 200_000;

/** Wejście i wyjście polecenia; w testach podstawiane w pamięci. */
interface CliIo {
  env: EnvSource;
  interactive: boolean;
  out(text: string): void;
  err(text: string): void;
  input(): Promise<string>;
  /** Interfejsy podstawiane w miejsce domyślnych. */
  services?: Record<string, unknown>;
}

interface Parsed {
  command: string;
  args: string[];
  options: Record<string, string>;
  cache: boolean;
  help: boolean;
}

class UsageError extends Error {}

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

function optionValue(name: string, value: string): unknown {
  if (NUMERIC.includes(name)) return Number(value);
  return name === "languages" ? value.split(",") : value;
}

/** Wejście narzędzia z argumentów wiersza poleceń. */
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

/** Kanał rozmowy trybu konsolowego: wiadomość trafia na wyjście, odpowiedzią agenta jest wartość opcji --reply. */
function consoleAgent(parsed: Parsed, io: CliIo): VoiceAgentPort {
  const reply = parsed.options["reply"] ?? "";
  return {
    message: async (text) => io.out("[wiadomość Operatora] " + text),
    reply: async () => reply,
    lastReply: () => (reply === "" ? null : reply),
  };
}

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

/** Wykonuje polecenie; kod 0 po sukcesie, 1 po błędzie polecenia, 2 po błędnym użyciu. */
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

function processIo(): CliIo {
  return {
    env: process.env,
    interactive: (process.stdin.isTTY === true || process.stdout.isTTY === true || process.stderr.isTTY === true) && !launchedByTool(),
    out: (text) => void process.stdout.write(text + "\n"),
    err: (text) => void process.stderr.write(text + "\n"),
    input: () => Bun.stdin.text(),
  };
}

if (import.meta.main) process.exit(await main(process.argv.slice(2), processIo()));

export { USAGE, main, parse };
export type { CliIo };
