// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: waitrules (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł wykrywa w wierszu poleceń polecenia oczekujące na zdarzenie zewnętrzne oraz
//   polecenia o nazwie programu nieustalonej statycznie, a następnie odrzuca je z odpowiednim kodem
//   błędu. Rozpoznaje wstrzymania, pętle odpytujące, odczyty blokujące, nasłuch i połączenia bez limitu
//   czasu, w tym w kodzie osadzonym i w wyrażeniach dialektu PowerShell.
// Zależności: klasa błędu narzędzia z modułu kontraktu, typy i analiza wiersza poleceń z modułów rozbioru
//   składni i analizy wywołań oraz analiza kodu osadzonego z modułu analizy kodu osadzonego.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ToolError } from "./contract.ts";
import type { CommandDialect, CommandLine, LoopBlock, Word } from "./cmdline.ts";
import { analyzeCommand, hasOption, makeWord, operands, optionValue } from "./invocation.ts";
import type { AnalysisOptions, CommandAnalysis, Invocation } from "./invocation.ts";
import { foldCode, inspectCode } from "./embedded.ts";

/** Polecenie czekające albo polecenie, którego nazwy programu nie da się ustalić statycznie. */
interface WaitingFinding {
  kind: "waiting" | "unresolved";
  /** Krótka nazwa przyczyny, na przykład `sleep`, `pętla odpytująca`. */
  name: string;
  fragment: string;
}

/** Opcje wykrywania poleceń oczekujących: najdłuższy dopuszczalny czas polecenia o znanym limicie oraz system wykonania. */
interface WaitingOptions extends AnalysisOptions {
  /** Najdłuższy dopuszczalny czas polecenia o znanym limicie (`ping -c`, `flock -w`), w sekundach. */
  maxSeconds?: number;
  /** System, na którym polecenie zostanie wykonane; od niego zależy znaczenie opcji programów systemowych w dialekcie PowerShell (`ping`). Domyślnie Windows; programy uruchamiające polecenia na tym serwerze podają `unix`. */
  platform?: "windows" | "unix";
}

/** Domyślny najdłuższy dopuszczalny czas polecenia o znanym limicie, wyrażony w sekundach. */
const MAX_SECONDS = 10;

interface RuleContext {
  analysis: CommandAnalysis;
  maxSeconds: number;
  windows: boolean;
}

type WaitRule = (invocation: Invocation, context: RuleContext) => string | null;

const texts = (invocation: Invocation): string[] => invocation.args.map((word) => word.text);
const always: WaitRule = (invocation) => invocation.program.toLowerCase();
const FOLLOW = /^(?:--follow(?:=.*)?|-[a-zA-Z0-9]*[fF][a-zA-Z0-9]*)$/;
const followed = (invocation: Invocation): boolean => hasOption(invocation.args, FOLLOW);

/** Liczba z opcji podanej osobno (`-c 5`) albo łącznie (`-c5`); `undefined`, gdy opcji nie ma. */
function numberOption(args: readonly Word[], letter: string): number | undefined {
  for (let index = 0; index < args.length; index += 1) {
    const text = args[index]?.text ?? "";
    if (text === "-" + letter) return Number(args[index + 1]?.text ?? Number.NaN);
    if (text.startsWith("-" + letter) && /^[\d.]+$/.test(text.slice(2))) return Number(text.slice(2));
  }
  return undefined;
}

/** Czas polecenia `ping` w sekundach; `null`, gdy polecenie nie ma limitu. */
function pingSeconds(invocation: Invocation, windows: boolean): number | null {
  const args = invocation.args;
  if (invocation.dialect === "powershell" && windows) {
    if (hasOption(args, /^[-/]t$/i)) return null;
    return numberOption(args, "n") ?? 4;
  }
  const count = numberOption(args, "c");
  const deadline = numberOption(args, "w");
  const interval = Math.max(numberOption(args, "i") ?? 1, numberOption(args, "W") ?? 0);
  const total = count === undefined ? null : count * interval;
  if (deadline !== undefined) return total === null ? deadline : Math.min(total, deadline);
  return total;
}

const pingRule: WaitRule = (invocation, context) => {
  const seconds = pingSeconds(invocation, context.windows);
  if (seconds === null) return "ping bez limitu";
  return seconds > context.maxSeconds || Number.isNaN(seconds) ? "ping z limitem ponad " + context.maxSeconds + " s" : null;
};

const connectionRule: WaitRule = (invocation, context) => {
  if (hasOption(invocation.args, /^-(?:Continuous|Repeat)$/i)) return "Test-Connection bez limitu";
  const count = Number(optionValue(invocation.args, /^-Count$/i)?.text ?? 4);
  const delay = Number(optionValue(invocation.args, /^-Delay$/i)?.text ?? 1);
  return count * delay > context.maxSeconds ? "Test-Connection z limitem ponad " + context.maxSeconds + " s" : null;
};

const flockRule: WaitRule = (invocation, context) => {
  if (hasOption(invocation.args, /^(?:-[a-zA-Z]*[nu][a-zA-Z]*|--nonblock|--nb|--unlock)$/)) return null;
  const limit = Number(optionValue(invocation.args, /^(?:-w|--timeout)$/)?.text ?? Number.NaN);
  return limit <= context.maxSeconds ? null : "flock czekający na blokadę";
};

const INFINITE_DEVICE = /^\/dev\/(?:zero|urandom|random|full)$/;
const LINKERS = new Set(["ln", "cp", "new-item", "mklink"]);

/** Ścieżka bez członów pustych, `.` i `..` oraz bez przedrostka `/proc/<pid>/root`. */
function plainPath(path: string): string {
  if (!path.startsWith("/")) return path;
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "..") parts.pop();
    else if (part !== "" && part !== ".") parts.push(part);
  }
  return ("/" + parts.join("/")).replace(/^\/proc\/[^/]+\/root(?=\/)/, "");
}

/** Nazwy dowiązań do urządzenia nieskończonego tworzonych w tym samym poleceniu (`ln -s /dev/zero z`). */
function deviceLinks(context: RuleContext): Map<string, string> {
  const links = new Map<string, string>();
  for (const other of context.analysis.invocations) {
    if (!LINKERS.has(other.program)) continue;
    const plain = operands(other.args).map((word) => word.text);
    const device = plain.map(plainPath).find((name) => INFINITE_DEVICE.test(name));
    const last = plain[plain.length - 1] ?? "";
    if (device !== undefined) links.set((INFINITE_DEVICE.test(plainPath(last)) ? device : last).replace(/\/+$/, "").replace(/^.*\//, ""), device);
  }
  return links;
}

/** Urządzenie nieskończone wskazane ścieżką albo nazwą dowiązania; `undefined`, gdy argument nim nie jest. */
function deviceOf(text: string, links: ReadonlyMap<string, string>): string | undefined {
  const plain = plainPath(text);
  if (INFINITE_DEVICE.test(plain)) return plain;
  if (links.size === 0) return undefined;
  const parts = plain.split("/").filter((part) => part !== "");
  return parts.map((part) => links.get(part)).find((device) => device !== undefined);
}
const STREAM_READERS = new Set(["cat", "tac", "od", "xxd", "hexdump", "strings", "wc", "sort", "uniq", "grep", "egrep", "fgrep", "md5sum", "sha1sum", "sha256sum", "sha512sum", "cksum", "base64", "tr", "cut", "sed", "awk", "tee", "pv", "gzip", "bzip2", "xz", "zstd", "cp", "get-content"]);

/** Granice ilości danych, do których odczyt strumienia bez końca jest oceniany jako ograniczony. */
const BYTES_MAX = 4 * 1024 ** 3;
const LINES_MAX = 10_000_000;
const BLOCKS_MAX = 1_000_000;
const DUMP_MAX = 10_000_000;
const SIZE_UNITS: Readonly<Record<string, number>> = { "": 1, c: 1, w: 2, b: 512, k: 1024, m: 1024 ** 2, g: 1024 ** 3, t: 1024 ** 4, p: 1024 ** 5, e: 1024 ** 6 };

/** Ilość zapisana liczbą z opcjonalną jednostką (`4096`, `4K`, `1MB`, `0x100`); `NaN`, gdy zapis jest inny. */
function sizeOf(text: string | undefined): number {
  const match = /^(\d+|0x[0-9a-f]+)([cwbkmgtpe]?)(?:i?b)?$/i.exec(text ?? "");
  return match === null ? Number.NaN : Number(match[1]) * (SIZE_UNITS[(match[2] ?? "").toLowerCase()] ?? 1);
}

/** Wartość opcji podanej osobno, łącznie z krótką nazwą albo po znaku `=` długiej nazwy; `undefined`, gdy opcji nie ma. */
function optionText(args: readonly string[], short: string, long: string): string | undefined {
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? "";
    if (arg === short || arg === long) return args[index + 1] ?? "";
    if (arg.startsWith(long + "=")) return arg.slice(long.length + 1);
    if (!arg.startsWith("--") && arg.startsWith(short)) return arg.slice(short.length);
  }
  return undefined;
}

function headBounded(args: readonly string[], lineless: boolean): boolean {
  const bytes = optionText(args, "-c", "--bytes");
  if (bytes !== undefined) return sizeOf(bytes) <= BYTES_MAX;
  if (lineless) return false;
  const lines = optionText(args, "-n", "--lines") ?? args.find((arg) => /^-\d+$/.test(arg))?.slice(1) ?? "10";
  return sizeOf(lines) <= LINES_MAX;
}

function copyBounded(args: readonly string[]): boolean {
  const value = (name: string): string | undefined => args.find((arg) => arg.startsWith(name + "="))?.slice(name.length + 1);
  const count = sizeOf(value("count"));
  const block = sizeOf(value("bs") ?? value("ibs") ?? "512");
  return count <= BLOCKS_MAX && count * block <= BYTES_MAX;
}

/**
 * Czy polecenie samo ogranicza ilość czytanych danych do wartości, która nie jest nastawą czasu. `lineless`
 * oznacza źródło bez znaków końca wiersza (`/dev/zero`): ograniczenie liczbą wierszy nigdy się tam nie spełnia.
 */
function bounded(invocation: Invocation, lineless = false): boolean {
  const args = texts(invocation);
  const rules: Readonly<Record<string, () => boolean>> = {
    head: () => headBounded(args, lineless),
    read: () => (lineless ? sizeOf(optionText(args, "-n", "--") ?? optionText(args, "-N", "--")) <= BLOCKS_MAX : true),
    dd: () => copyBounded(args),
    od: () => sizeOf(optionText(args, "-N", "--read-bytes")) <= DUMP_MAX,
    hexdump: () => sizeOf(optionText(args, "-n", "--length")) <= DUMP_MAX,
    xxd: () => sizeOf(optionText(args, "-l", "-len")) <= DUMP_MAX,
    sed: () => !lineless && args.some((arg) => /(?:^|[;{\s])\d+\s*q\b/.test(arg)),
    awk: () => !lineless && args.some((arg) => /\bF?NR\s*(?:==|>=|>)\s*\d+[^}]*\bexit\b/.test(arg)),
  };
  return Object.hasOwn(rules, invocation.program) && rules[invocation.program]?.() === true;
}

/** Czy dalszy człon tego samego potoku kończy czytanie strumienia. */
function boundedDownstream(invocation: Invocation, context: RuleContext, lineless = false): boolean {
  return context.analysis.invocations.some((other) => other.line === invocation.line && other.unit.pipeline === invocation.unit.pipeline && other.unitIndex > invocation.unitIndex && bounded(other, lineless));
}

/** Czytanie urządzenia nieskończonego (`/dev/zero`, `/dev/urandom`) bez ograniczenia ilości danych. */
const deviceRule: WaitRule = (invocation, context) => {
  const links = deviceLinks(context);
  const first = (candidates: readonly string[]): string | undefined => candidates.map((text) => deviceOf(text, links)).find((device) => device !== undefined);
  const redirected = first(invocation.unit.redirects.filter((redirect) => redirect.operator === "<").map((redirect) => redirect.target?.text ?? ""));
  const reads = STREAM_READERS.has(invocation.program) || invocation.program === "head" || invocation.program === "tail";
  const named = reads ? first(texts(invocation)) : undefined;
  const copied = invocation.program === "dd" ? first(texts(invocation).filter((arg) => arg.startsWith("if=")).map((arg) => arg.slice(3))) : undefined;
  const device = redirected ?? named ?? copied;
  if (device === undefined) return null;
  const lineless = /zero|full/.test(device);
  return bounded(invocation, lineless) || boundedDownstream(invocation, context, lineless) ? null : "odczyt urządzenia nieskończonego bez ograniczenia albo z ograniczeniem będącym nastawą czasu";
};

const catRule: WaitRule = (invocation) => {
  if (invocation.dialect === "powershell" || invocation.fed || invocation.supplied) return null;
  return operands(invocation.args).some((word) => word.text !== "-") ? null : "cat bez pliku";
};

/** `yes` bez odbiorcy albo z odbiorcą, który czyta strumień bez końca (`yes | cat`). */
const yesRule: WaitRule = (invocation, context) => {
  if (!invocation.unit.piped) return "yes bez odbiorcy";
  const downstream = context.analysis.invocations.filter((other) => other.line === invocation.line && other.unit.pipeline === invocation.unit.pipeline && other.unitIndex > invocation.unitIndex);
  return downstream.length > 0 && downstream.every((other) => STREAM_READERS.has(other.program) && !bounded(other)) ? "yes z odbiorcą bez ograniczenia" : null;
};

/** Odczyt potoku nazwanego utworzonego w tym samym poleceniu: brak drugiej strony wstrzymuje polecenie bez końca. */
const fifoRule: WaitRule = (invocation, context) => {
  if (invocation.program === "mknod" && !texts(invocation).includes("p")) return null;
  const names = operands(invocation.args, /^(?:-m|--mode|-Z|--context)$/).map((word) => word.text).filter((name) => name !== "p");
  const used = context.analysis.invocations.some((other) => other.unit !== invocation.unit && (texts(other).some((arg) => names.includes(arg)) || other.unit.redirects.some((redirect) => names.includes(redirect.target?.text ?? ""))));
  return used ? "odczyt potoku nazwanego" : null;
};

const SQL_WAITING = /sleep|\bwaitfor\s+delay\b|\bbenchmark\s*\(|\badvisory_lock\b|\bdbms_lock\b|\b(?:recursive|generate_series|randomblob|zeroblob)\b[^]{0,400}?\d{7,}/i;
/** Klient bazy danych: zapytanie z opcji albo argumentu wstrzymujące wykonanie po stronie serwera (`pg_sleep`, `SLEEP`, `WAITFOR DELAY`). */
const sqlRule: WaitRule = (invocation) => (texts(invocation).some((arg) => SQL_WAITING.test(arg)) ? "wstrzymanie w zapytaniu" : null);

const socatRule: WaitRule = (invocation) => {
  if (texts(invocation).some((arg) => /LISTEN|ACCEPT|RECVFROM|^(?:PTY|PIPE)\b/i.test(arg))) return "nasłuch gniazda";
  return texts(invocation).some((arg) => /\b(?:ignoreeof|fork|forever|retry|interval|readbytes)\b/i.test(arg)) ? "socat z opcją podtrzymania odczytu" : null;
};

const STOP_SIGNAL = /^-?(?:SIG)?(?:STOP|TSTP|TTIN|TTOU)$|^-(?:19|20|21|22)$/i;
/** Sygnał wstrzymania procesu (`kill -STOP $$`): polecenie zatrzymuje własny terminal i zadanie nie kończy się. */
const stopSignalRule: WaitRule = (invocation) => {
  const words = texts(invocation);
  const named = words.some((arg, index) => STOP_SIGNAL.test(arg) && (arg.startsWith("-") || /^(?:-s|--signal|-n)$/.test(words[index - 1] ?? "")));
  return named || words.some((arg) => /^--signal=(?:SIG)?(?:STOP|TSTP|TTIN|TTOU|19|20|21|22)$/i.test(arg)) ? "sygnał wstrzymania procesu" : null;
};

const SERVER_MODULES = /^(?:http\.server|SimpleHTTPServer|CGIHTTPServer|smtpd|aiosmtpd|pyftpdlib|uvicorn|gunicorn|hypercorn|daphne|jupyter\w*|notebook|tkinter|idlelib|pdb|turtledemo|watchdog\S*|livereload|mkdocs|streamlit|celery|twisted\S*)$/;
/** Interpreter uruchamiający serwer albo program interaktywny modułem lub opcją (`python3 -m http.server`, `php -S`). */
const serverRule: WaitRule = (invocation) => {
  const words = texts(invocation);
  if (invocation.program === "php") return hasOption(invocation.args, /^-S/) ? "serwer wbudowany php" : null;
  if (invocation.program === "ruby") return words.includes("-run") && words.some((arg) => /httpd/.test(arg)) ? "serwer wbudowany ruby" : null;
  const module = words[words.indexOf("-m") + 1] ?? "";
  if (/^(?:flask|django)$/.test(module)) return words.some((arg) => /^(?:run|runserver)$/.test(arg)) ? "serwer z modułu " + module : null;
  return words.includes("-m") && SERVER_MODULES.test(module) ? "serwer albo program interaktywny z modułu " + module : null;
};

/** Program z opcją ograniczenia przepustowości: wartość opcji staje się nastawą czasu trwania. */
const throttle = (pattern: RegExp): WaitRule => (invocation) => (hasOption(invocation.args, pattern) ? invocation.program + " z ograniczeniem przepustowości" : null);

/** `seq` o liczbie wierszy, której wypisanie trwa jak wstrzymanie; `true`, gdy liczba przekracza granicę. */
const seqHuge = (invocation: Invocation): boolean => {
  const values = operands(invocation.args, /^(?:-[fsw]|--format|--separator)$/).map((word) => Number(word.text));
  const [first = 1, second, third] = values;
  const turns = third !== undefined ? ((third - first) / (second || 1)) : second !== undefined ? second - first : first;
  return Math.abs(turns) > LINES_MAX * 10 || Number.isNaN(turns);
};
const opensslRule: WaitRule = (invocation) => (/^(?:s_server|s_time|ocsp|dtls1?_server)$/.test(texts(invocation)[0] ?? "") && (texts(invocation)[0] !== "ocsp" || hasOption(invocation.args, /^-port$/)) ? "nasłuch gniazda" : null);

/** Programy, których argumenty są treścią do wypisania albo wzorcem wyszukiwania, a nie poleceniem. */
const TEXT_PROGRAMS = new Set(["echo", "printf", "grep", "egrep", "fgrep", "rg", "ag", "ack", "write-output", "write-host", "select-string", "sleep", "usleep", "snooze", "start-sleep", "timeout"]);
const HIDDEN_WAIT = /(?:^|[\s;|&!(){}=:,/])(?:sleep|usleep|snooze|start-sleep)\s+(?:-\w+\s+)*[\d.$]/i;

/** Wywołanie funkcji wstrzymującej w argumentach programu, który sam wykonuje kod (`gdb -ex 'python …'`). */
const HIDDEN_CALL = /(?:sleep|usleep|snooze)\)?\s*\(\s*[\d.$]/i;
const CODE_RUNNERS = new Set(["gdb", "lldb"]);

/** Polecenie wstrzymujące przekazane innemu programowi w argumentach (`docker run obraz sleep 4`, `sed '1e sleep 4'`). */
const hiddenRule: WaitRule = (invocation) => {
  if (TEXT_PROGRAMS.has(invocation.program.toLowerCase()) || invocation.program === "") return null;
  if (invocation.program === "git" && !texts(invocation).some((arg) => /^(?:-c|config|alias\.)/.test(arg))) return null;
  const joined = foldCode(texts(invocation).join(" ")).replace(/\\/g, "");
  return HIDDEN_WAIT.test(joined) || (CODE_RUNNERS.has(invocation.program) && HIDDEN_CALL.test(joined)) ? "polecenie wstrzymujące w argumentach programu " + invocation.program : null;
};

/** Ustalenie w kodzie wbudowanym interpretera: wstrzymanie, pętla zajęta albo treść wyliczana. */
function codeFinding(invocation: Invocation): WaitingFinding | null {
  if (invocation.code === null) return null;
  const found = inspectCode(invocation.code);
  return found === null ? null : { kind: found.kind, name: found.name, fragment: invocation.fragment };
}

const LIMIT_OPTIONS: Readonly<Record<string, RegExp>> = {
  curl: /^(?:-m|--max-time|--connect-timeout|--retry-delay|--retry-max-time|--expect100-timeout|--keepalive-time)$/,
  wget: /^(?:-T|-w|--timeout|--wait|--waitretry|--connect-timeout|--read-timeout|--dns-timeout)$/,
  nc: /^(?:-w|-q|-i)$/, ncat: /^(?:-w|-i|--wait|--idle-timeout|--delay|-d)$/, netcat: /^(?:-w|-q|-i)$/,
  telnet: /^-w$/, socat: /^-T$/, nmap: /^--(?:host-timeout|scan-delay)$/, dig: /^\+(?:time|timeout)$/, nslookup: /^-timeout$/,
};
const CONNECT_TIMEOUT = /^(?:-o)?(?:ConnectTimeout|ServerAliveInterval)[= ]([\d.]+)$/i;

/** Wartość liczbowa opcji podanej osobno, po znaku `=` albo łącznie z jednoliterową nazwą. */
function limitValues(args: readonly Word[], option: RegExp): number[] {
  const values: number[] = [];
  args.forEach((word, index) => {
    const [name, attached] = word.text.split(/=(.*)/s);
    if (option.test(name ?? "")) values.push(Number.parseFloat(attached ?? args[index + 1]?.text ?? ""));
    else if (/^-[A-Za-z][\d.]+$/.test(word.text) && option.test(word.text.slice(0, 2))) values.push(Number.parseFloat(word.text.slice(2)));
  });
  return values;
}

const SECURE_PROGRAMS = new Set(["ssh", "scp", "sftp"]);

/** Limity połączenia programów `ssh`, `scp`, `sftp` z opcji `-o ConnectTimeout=N` podanej łącznie albo osobno. */
function connectLimits(invocation: Invocation): number[] {
  const words = texts(invocation);
  return words.flatMap((arg, index) => {
    const match = CONNECT_TIMEOUT.exec(arg === "-o" ? "-o" + (words[index + 1] ?? "") : arg);
    return match === null ? [] : [Number(match[1])];
  });
}

function limitValuesOf(invocation: Invocation): number[] {
  if (SECURE_PROGRAMS.has(invocation.program)) return connectLimits(invocation);
  const option = Object.hasOwn(LIMIT_OPTIONS, invocation.program) ? LIMIT_OPTIONS[invocation.program] : undefined;
  return option === undefined ? [] : limitValues(invocation.args, option);
}

const UNIT_SECONDS: Readonly<Record<string, number>> = { "": 1, s: 1, m: 60, h: 3600, d: 86_400 };

/** Czas zapisany liczbą z opcjonalną jednostką (`4`, `90s`, `2m`); `NaN`, gdy zapis jest inny. */
function durationOf(text: string | undefined): number {
  const match = /^(\d+(?:\.\d+)?)([smhd]?)$/.exec(text ?? "");
  return match === null ? Number.NaN : Number(match[1]) * (UNIT_SECONDS[match[2] ?? ""] ?? 1);
}

const unlimited = (value: number): number => (Number.isNaN(value) ? Number.POSITIVE_INFINITY : value);

/** Limit nadany poleceniu przez poprzedzający program `timeout N`; `undefined`, gdy polecenie nie jest nim objęte. */
function wrappedLimit(invocation: Invocation, context: RuleContext): number | undefined {
  if (!invocation.via.includes("timeout")) return undefined;
  const all = context.analysis.invocations;
  const wrapper = all.slice(0, all.indexOf(invocation)).reverse().find((other) => other.program === "timeout");
  const seconds = durationOf(operands(wrapper?.args ?? [], /^(?:-[sk]|--signal|--kill-after)$/)[0]?.text);
  return Number.isNaN(seconds) || seconds === 0 ? undefined : seconds;
}

/** Czas trwania polecenia w sekundach wynikający z jego argumentów: `0` bez oczekiwania, nieskończoność bez limitu. */
type LimitRule = (invocation: Invocation, context: RuleContext) => number;

const INFORMATIVE = /^(?:-V|--version|-h|--help|--manual|-G|-Q)$/;

/** Program sieciowy: najdłuższa wartość opcji limitu; bez opcji limit programu `timeout`, a bez niego brak limitu. */
const networkLimit: LimitRule = (invocation, context) => {
  if (hasOption(invocation.args, INFORMATIVE)) return 0;
  const values = limitValuesOf(invocation);
  if (values.length > 0) return values.reduce((longest, value) => Math.max(longest, unlimited(value)), 0);
  return wrappedLimit(invocation, context) ?? Number.POSITIVE_INFINITY;
};

/** Program z opcjonalnym limitem (`dig +time`): oceniana jest tylko podana wartość. */
const optionalLimit: LimitRule = (invocation) => limitValuesOf(invocation).reduce((longest, value) => Math.max(longest, unlimited(value)), 0);

const curlLimit: LimitRule = (invocation, context) => {
  const words = texts(invocation);
  const local = words.some((arg) => /^file:\/\//.test(arg)) && !words.some((arg) => /^(?:https?|s?ftps?|scp|wss?|telnet|dict|gopher):/i.test(arg));
  return local ? 0 : networkLimit(invocation, context);
};

const copyLimit: LimitRule = (invocation, context) => (operands(invocation.args).some((word) => /^[^/]+:/.test(word.text)) ? networkLimit(invocation, context) : 0);

const socatLimit: LimitRule = (invocation, context) => (texts(invocation).some((arg) => /^(?:TCP|UDP|SSL|OPENSSL|SCTP)[46]?(?:-CONNECT)?:/i.test(arg)) ? networkLimit(invocation, context) : 0);

const opensslLimit: LimitRule = (invocation, context) => {
  const sub = texts(invocation)[0] ?? "";
  if (sub === "speed") return unlimited(Number(optionValue(invocation.args, /^-seconds$/)?.text ?? 3)) * 6;
  return sub === "s_client" ? (wrappedLimit(invocation, context) ?? Number.POSITIVE_INFINITY) : 0;
};

/** Liczba z opcji jednoliterowej podanej osobno, łącznie albo w grupie liter (`-n 5`, `-n5`, `-bn5`). */
function lettered(args: readonly Word[], letter: string): number | undefined {
  const pattern = new RegExp("^-[a-zA-Z]*" + letter + "([\\d.]*)$");
  for (let index = 0; index < args.length; index += 1) {
    const match = pattern.exec(args[index]?.text ?? "");
    if (match !== null) return Number(match[1] !== "" ? match[1] : (args[index + 1]?.text ?? Number.NaN));
  }
  return undefined;
}

/** Program raportujący okresowo (`vmstat okres liczba`): czas to okres razy liczba raportów po pierwszym. */
const periodic = (valued?: RegExp): LimitRule => (invocation) => {
  const values = operands(invocation.args, valued).map((word) => word.text).filter((text) => /^\d+(?:\.\d+)?$/.test(text)).map(Number);
  if (values.length < 2) return values.length === 0 ? 0 : Number.POSITIVE_INFINITY;
  const [interval = 0, count = 0] = values.slice(-2);
  return interval * Math.max(0, count - 1);
};

const seqLimit: LimitRule = (invocation, context) => (seqHuge(invocation) ? (wrappedLimit(invocation, context) ?? Number.POSITIVE_INFINITY) : 0);

/** `top` bez trybu wsadowego ocenia strażnica poleceń interaktywnych; w trybie wsadowym czas wyznacza liczba odświeżeń. */
const topLimit: LimitRule = (invocation) => {
  const turns = lettered(invocation.args, "n");
  if (!hasOption(invocation.args, /^-[a-zA-Z]*b/)) return 0;
  return turns === undefined ? Number.POSITIVE_INFINITY : unlimited((lettered(invocation.args, "d") ?? 3) * Math.max(0, turns - 1));
};

const freeLimit: LimitRule = (invocation) => {
  const period = lettered(invocation.args, "s");
  if (period === undefined) return 0;
  const count = lettered(invocation.args, "c");
  return count === undefined ? Number.POSITIVE_INFINITY : unlimited(period * Math.max(0, count - 1));
};

const stressLimit: LimitRule = (invocation) => (hasOption(invocation.args, INFORMATIVE) ? 0 : unlimited(durationOf(optionValue(invocation.args, /^(?:-t|--timeout)$/)?.text)));
const mediaLimit: LimitRule = (invocation) => (hasOption(invocation.args, /^-(?:re|readrate|stream_loop)$/) ? unlimited(durationOf(optionValue(invocation.args, /^-t$/)?.text)) : 0);
const requestLimit: LimitRule = (invocation) => unlimited(Number(optionValue(invocation.args, /^-(?:TimeoutSec|ConnectionTimeoutSeconds|OperationTimeoutSeconds)$/i)?.text ?? Number.NaN));

const LIMIT_RULES = new Map<string, LimitRule>(
  Object.entries({
    curl: curlLimit, wget: networkLimit, nc: networkLimit, ncat: networkLimit, netcat: networkLimit, telnet: networkLimit,
    ssh: networkLimit, scp: copyLimit, sftp: networkLimit, socat: socatLimit, openssl: opensslLimit,
    nmap: optionalLimit, dig: optionalLimit, nslookup: optionalLimit,
    vmstat: periodic(/^-[Sp]$/), iostat: periodic(/^-[pgjo]$/), mpstat: periodic(/^-[PNo]$/), pidstat: periodic(/^-[pCGTUe]$/), sar: periodic(/^-[efosinPIjm]$/),
    dstat: periodic(), nfsiostat: periodic(), cifsiostat: periodic(), tapestat: periodic(),
    top: topLimit, free: freeLimit, seq: seqLimit, stress: stressLimit, "stress-ng": stressLimit, ffmpeg: mediaLimit, ffplay: mediaLimit,
    "invoke-webrequest": requestLimit, "invoke-restmethod": requestLimit,
  }),
);

/** Sposób nadania limitu podawany w odrzuceniu polecenia bez limitu. */
const LIMIT_HINTS: Readonly<Record<string, string>> = {
  curl: "--max-time N", wget: "--timeout=N", nc: "-w N", ncat: "-w N", netcat: "-w N", ssh: "-o ConnectTimeout=N", scp: "-o ConnectTimeout=N", sftp: "-o ConnectTimeout=N",
  seq: "mniejsza liczba wierszy albo timeout N seq", "invoke-webrequest": "-TimeoutSec N", "invoke-restmethod": "-TimeoutSec N", stress: "-t N", "stress-ng": "-t N", top: "-b -n N", free: "-c N", ffmpeg: "-t N",
  vmstat: "okres i liczba raportów", iostat: "okres i liczba raportów", mpstat: "okres i liczba raportów", pidstat: "okres i liczba raportów", sar: "okres i liczba raportów",
};

const SOCKET_DEVICE = /^\/dev\/(?:tcp|udp)\//;

/** Czas oczekiwania wynikający z argumentów polecenia; `0`, gdy polecenie nie czeka, nieskończoność, gdy nie ma limitu. */
function limitSeconds(invocation: Invocation, context: RuleContext): number {
  if (invocation.program === "ping" || invocation.program === "ping6") return invocation.dialect === "powershell" && context.windows ? 0 : (pingSeconds(invocation, context.windows) ?? 0);
  if (invocation.unit.redirects.some((redirect) => SOCKET_DEVICE.test(redirect.target?.text ?? ""))) return wrappedLimit(invocation, context) ?? Number.POSITIVE_INFINITY;
  const rule = LIMIT_RULES.get(invocation.program) ?? (CMDLET_NAME.test(invocation.program) ? LIMIT_RULES.get(invocation.program.toLowerCase()) : undefined);
  return rule === undefined ? 0 : rule(invocation, context);
}

function unlimitedName(invocation: Invocation, maxSeconds: number): string {
  const hint = LIMIT_HINTS[invocation.program.toLowerCase()] ?? "timeout N polecenie";
  return (invocation.program === "" ? "połączenie" : invocation.program) + " bez limitu czasu (wymagany limit do " + maxSeconds + " s: " + hint + ")";
}

/** Krotność wykonania polecenia w pętli: liczba słów listy `for` znanej dosłownie, w pozostałych pętlach bez ograniczenia. */
function repeats(invocation: Invocation): number {
  let factor = 1;
  for (const id of invocation.unit.loops) {
    const loop = invocation.line.loops[id];
    const list = loop?.kind === "for" ? /^for\s+\w+\s+in\s+([^]*)$/.exec(loop.header.trim())?.[1] : undefined;
    factor *= list === undefined || /[$`*?{(]/.test(list) ? Number.POSITIVE_INFINITY : Math.max(1, list.trim().split(/\s+/).length);
  }
  return factor;
}

/** Łączny czas poleceń o znanym limicie: łańcuch krótkich oczekiwań jest oceniany jak jedno długie. */
function limitFinding(context: RuleContext): WaitingFinding | null {
  const { analysis, maxSeconds } = context;
  let total = 0;
  let last: Invocation | null = null;
  for (const invocation of analysis.invocations) {
    const seconds = limitSeconds(invocation, context);
    if (!(seconds > 0)) continue;
    if (seconds === Number.POSITIVE_INFINITY) return { kind: "waiting", name: unlimitedName(invocation, maxSeconds), fragment: invocation.fragment };
    total += seconds * repeats(invocation);
    last = invocation;
  }
  if (last === null || total <= maxSeconds) return null;
  return { kind: "waiting", name: "łączny limit czasu poleceń ponad " + maxSeconds + " s", fragment: last.fragment };
}

const containerRule: WaitRule = (invocation) => {
  const words = texts(invocation);
  if (words.includes("logs") && followed(invocation)) return "śledzenie dziennika";
  if (operands(invocation.args)[0]?.text === "wait") return invocation.program + " wait";
  return null;
};

const clusterRule: WaitRule = (invocation) => {
  const plain = operands(invocation.args).map((word) => word.text);
  if (plain[0] === "wait") return "kubectl wait";
  if (plain[0] === "rollout" && plain[1] === "status") return "kubectl rollout status";
  if (plain.includes("logs") && followed(invocation)) return "śledzenie dziennika";
  return hasOption(invocation.args, /^(?:-w|--watch|--watch-only)(?:=true)?$/) ? "kubectl --watch" : null;
};

const option = (pattern: RegExp, name: string): WaitRule => (invocation) => (hasOption(invocation.args, pattern) ? name : null);

const WAIT_RULES = new Map<string, WaitRule>(
  Object.entries({
    sleep: always, usleep: always, snooze: always, wait: always, watch: always, inotifywait: always, fswatch: always, entr: always, pause: always,
    suspend: always, trickle: always, nodemon: always, "http-server": always, "live-server": always, "browser-sync": always,
    kill: stopSignalRule, pkill: stopSignalRule, killall: stopSignalRule, skill: stopSignalRule,
    python: serverRule, php: serverRule, ruby: serverRule,
    pv: throttle(/^(?:-[a-zA-Z]*L|--rate-limit)/), rsync: throttle(/^--bwlimit/), curl: throttle(/^--limit-rate/), wget: throttle(/^--limit-rate/), scp: throttle(/^-l$/),

    "start-sleep": always, "wait-process": always, "wait-job": always, "wait-event": always, "wait-debugger": always,
    tail: option(FOLLOW, "tail -f"),
    read: option(/^-[a-zA-Z]*t/, "read -t"),
    gh: (invocation) => (texts(invocation).includes("--watch") || /^run watch\b/.test(texts(invocation).join(" ")) ? "gh watch" : null),
    docker: containerRule, podman: containerRule, "docker-compose": containerRule,
    kubectl: clusterRule, oc: clusterRule,
    systemctl: option(/^--wait$/, "systemctl --wait"),
    "systemd-run": option(/^--wait$/, "systemd-run --wait"),
    journalctl: option(FOLLOW, "śledzenie dziennika"),
    dmesg: option(/^(?:-[a-zA-Z]*[wW][a-zA-Z]*|--follow(?:-new)?)$/, "śledzenie dziennika"),
    pm2: (invocation) => (texts(invocation)[0] === "logs" ? "śledzenie dziennika" : null),
    less: option(/^\+F$/, "less +F"),
    "start-process": option(/^-Wait$/i, "start-process -wait"),
    "get-content": option(/^-Wait$/i, "get-content -wait"),
    "receive-job": option(/^-Wait$/i, "receive-job -wait"),
    timeout: option(/^\/t$/i, "timeout /t"),
    cat: catRule,
    xargs: xargsRule,
    yes: yesRule,
    mkfifo: fifoRule, mknod: fifoRule,
    socat: socatRule,
    psql: sqlRule, mysql: sqlRule, mariadb: sqlRule, sqlite3: sqlRule, sqlcmd: sqlRule,
    openssl: opensslRule,
    nc: option(/^(?:-[a-zA-Z]*l[a-zA-Z]*|--listen)$/, "nc -l"),
    ncat: option(/^(?:-[a-zA-Z]*l[a-zA-Z]*|--listen)$/, "nc -l"),
    netcat: option(/^(?:-[a-zA-Z]*l[a-zA-Z]*|--listen)$/, "nc -l"),
    ping: pingRule, ping6: pingRule,
    "test-connection": connectionRule,
    flock: flockRule,
    lockfile: (invocation) => (hasOption(invocation.args, /^-r$/) && !texts(invocation).includes("-1") ? null : "lockfile czekający na blokadę"),
  }),
);

const CMDLET_NAME = /^[A-Za-z]+-[A-Za-z]+$/;

/** Nazwa polecenia PowerShell (`Czasownik-Rzeczownik`) jest rozpoznawana bez względu na wielkość liter także w dialekcie bash. */
function ruleOf(program: string): WaitRule | undefined {
  return WAIT_RULES.get(program) ?? (CMDLET_NAME.test(program) ? WAIT_RULES.get(program.toLowerCase()) : undefined);
}

/**
 * Długie opcje, od których zależy ocena, z najkrótszym skrótem przyjmowanym przez program: programy GNU rozwijają
 * jednoznaczny początek nazwy opcji (`tail --fol`), więc reguły dostają nazwę pełną.
 */
const ABBREVIATED: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  tail: { follow: 1 }, journalctl: { follow: 3 }, dmesg: { follow: 3 }, pv: { "rate-limit": 6 }, wget: { "limit-rate": 2 },
  systemctl: { wait: 3 }, "systemd-run": { wait: 3 }, nc: { listen: 2 }, ncat: { listen: 2 }, netcat: { listen: 2 },
};
const LONG_OPTION = /^--([a-z][a-z-]*)(=[^]*)?$/;

function fullOption(text: string, known: Readonly<Record<string, number>>): string {
  const match = LONG_OPTION.exec(text);
  const name = match?.[1] ?? "";
  const full = Object.keys(known).find((option) => option !== name && option.startsWith(name) && name.length >= (known[option] ?? 1));
  return match === null || full === undefined ? text : "--" + full + (match[2] ?? "");
}

function withFullOptions(invocation: Invocation): Invocation {
  const known = ABBREVIATED[invocation.program];
  if (known === undefined) return invocation;
  return { ...invocation, args: invocation.args.map((word) => (fullOption(word.text, known) === word.text ? word : makeWord(fullOption(word.text, known)))) };
}

function invocationFinding(given: Invocation, context: RuleContext): string | null {
  const invocation = withFullOptions(given);
  return ruleOf(invocation.program)?.(invocation, context) ?? deviceRule(invocation, context);
}

const ENDLESS_HEADER = /^while\s+(?:\S*\/)?(?:true|:|\(\(\s*1\s*\)\)|\[\[?\s+1\s+\]\]?|test\s+1)\s*$/;
const ENDLESS_FOR = /^for\s*\(\([^;]*;\s*;/;
const COUNTING_FOR = /\$\(\s*seq\b|`\s*seq\b|\{\d+\.\.\d+|\(\(/;
const STRONG_PROBES = new Set(["pgrep", "pidof", "ps", "curl", "wget", "nc", "ping", "pg_isready", "nslookup", "dig", "ss", "netstat", "lsof"]);
const FILE_TEST = /^-[edfsSprwxLh]$/;

/** Czy polecenie sprawdza stan procesu, sieci albo pliku. */
function probes(invocation: Invocation, files: boolean): boolean {
  const args = texts(invocation);
  if (STRONG_PROBES.has(invocation.program)) return true;
  if (invocation.program === "kill") return args.includes("-0");
  if (invocation.program === "systemctl") return args.some((arg) => /^is-(?:active|enabled|failed)$/.test(arg));
  if (invocation.program === "docker" || invocation.program === "podman") return args.includes("inspect") || args.includes("ps");
  if (files && CONTENT_PROBES.has(invocation.program)) return true;
  return files && TEST_PROGRAMS.has(invocation.program) && FILE_TEST.test((args[0] === "!" ? args[1] : args[0]) ?? "");
}

const TEST_PROGRAMS = new Set(["[", "test", "[["]);
/** Programy odczytujące stan pliku albo jego treść: w warunku pętli i w pętli liczącej z wyjściem są odpytywaniem. */
const CONTENT_PROBES = new Set(["grep", "egrep", "fgrep", "zgrep", "rg", "ag", "cat", "ls", "stat", "find", "diff", "cmp", "wc", "jq", "head", "tail", "pgrep"]);
/** Warunek pętli porównujący wynik odczytu pliku albo stanu (`[ "$(cat plik)" != gotowe ]`). */
const PROBING_HEADER = /(?:\$\(|`)\s*(?:<|(?:cat|grep|egrep|fgrep|rg|ls|stat|find|wc|jq|head|tail|pgrep|pidof|ps|curl|wget|date|sed|awk|cut|tr)\b)/;
const GENERATORS = new Set(["seq", "yes", "jot"]);

/** Generator zasilający pętlę potokiem: `endless` dla strumienia bez końca albo o liczbie wierszy od progu pętli zajętej. */
function feeder(upstream: readonly Invocation[]): "endless" | "counted" | null {
  const generators = upstream.filter((invocation) => GENERATORS.has(invocation.program));
  if (generators.length === 0) return null;
  const huge = generators.some((invocation) => invocation.program === "yes" || texts(invocation).some((arg) => !(Number(arg) < BUSY_TURNS)));
  return huge ? "endless" : "counted";
}

/** Polecenia, które nie wykonują pracy: przypisanie, polecenie puste, arytmetyka. */
const IDLE_PROGRAMS = new Set(["", ":", "true", "let", "continue", "((", "declare", "local", "typeset", "export"]);
const CLOCK_HEADER = /\bSECONDS\b|\bEPOCH(?:SECONDS|REALTIME)\b|\bdate\b|\bBASH_MONOSECONDS\b|\buptime\b|\/proc\/uptime/;
/** Liczba obrotów pętli liczącej, od której pętla bez polecenia w treści jest oceniana jako wstrzymanie. */
const BUSY_TURNS = 100000;
const CONSTANT_TEST = /^while\s+(?:\[\[?|test)\s+[^$`]*$/;

/** Pętla zajęta: warunek zależny od zegara, warunek stały albo treść bez żadnego polecenia wykonującego pracę. */
function busyLoop(loop: LoopBlock, condition: Invocation[], body: Invocation[], fed: "endless" | "counted" | null): string | null {
  if (loop.kind !== "for" && (CLOCK_HEADER.test(loop.header) || condition.some((invocation) => invocation.program === "date"))) return "pętla zajęta z warunkiem czasu";
  if (CONSTANT_TEST.test(loop.header.trim())) return "pętla bez końca";
  const idle = body.every((invocation) => IDLE_PROGRAMS.has(invocation.program));
  if (!idle) return null;
  if (loop.kind === "for") return COUNTING_FOR.test(loop.header) ? "pętla zajęta bez polecenia w treści" : null;
  if (condition.some((invocation) => invocation.program === "read" || invocation.program === "mapfile")) return fed === "endless" ? "pętla zajęta zasilana generatorem" : null;
  const bounds = loop.header.match(/(?<![\w$])\d+(?!\w)/g) ?? [];
  const counted = bounds.length > 0 && bounds.every((bound) => Number(bound) < BUSY_TURNS) && !body.every((invocation) => invocation.program === ":" || invocation.program === "true");
  return counted ? null : "pętla zajęta bez polecenia w treści";
}

function loopFinding(loop: LoopBlock, line: CommandLine, analysis: CommandAnalysis): string | null {
  if (loop.kind === "until") return "pętla until";
  const members = (indexes: readonly number[]): Invocation[] => analysis.invocations.filter((invocation) => invocation.line === line && indexes.includes(invocation.unitIndex));
  const condition = members(loop.condition);
  const body = members(loop.body);
  const head = condition[0];
  const upstream = head === undefined ? [] : analysis.invocations.filter((invocation) => invocation.line === line && invocation.unit.pipeline === head.unit.pipeline && invocation.unitIndex < head.unitIndex);
  const fed = feeder(upstream);
  return knownLoop(loop, condition, body, fed) ?? (line.dialect === "powershell" ? null : busyLoop(loop, condition, body, fed));
}

/** Czy pętla `while` liczy obroty: warunek z samych porównań albo odczyt wierszy generatora. */
function countingWhile(condition: readonly Invocation[], fed: "endless" | "counted" | null): boolean {
  if (condition.some((invocation) => invocation.program === "read" || invocation.program === "mapfile")) return fed !== null;
  return condition.length > 0 && condition.every((invocation) => TEST_PROGRAMS.has(invocation.program) || invocation.program === "((" || invocation.program === "let");
}

function knownLoop(loop: LoopBlock, condition: Invocation[], body: Invocation[], fed: "endless" | "counted" | null): string | null {
  const leaves = body.some((invocation) => invocation.program === "break" || invocation.program === "exit" || invocation.program === "return");
  if (loop.kind === "for") {
    if (ENDLESS_FOR.test(loop.header)) return "pętla bez końca";
    return leaves && body.some((invocation) => probes(invocation, COUNTING_FOR.test(loop.header))) ? "pętla odpytująca" : null;
  }
  if (ENDLESS_HEADER.test(loop.header) || condition.some((invocation) => invocation.program === "true" || invocation.program === ":")) return "pętla bez końca";
  if (condition.some((invocation) => probes(invocation, true)) || PROBING_HEADER.test(loop.header)) return "pętla odpytująca";
  return leaves && body.some((invocation) => probes(invocation, countingWhile(condition, fed))) ? "pętla odpytująca" : null;
}

/** `xargs` uruchamiający polecenie dla każdego wiersza generatora bez końca: pętla zajęta zapisana potokiem. */
function xargsRule(invocation: Invocation, context: RuleContext): string | null {
  if (!hasOption(invocation.args, /^(?:-[nLIi]|--max-args|--max-lines|--replace)/)) return null;
  const upstream = context.analysis.invocations.filter((other) => other.line === invocation.line && other.unit.pipeline === invocation.unit.pipeline && other.unitIndex < invocation.unitIndex);
  return feeder(upstream) === "endless" ? "pętla zajęta zasilana generatorem" : null;
}

/** Wyrażenia PowerShell poza pozycją nazwy programu; sprawdzane na tekście bez treści napisów. */
const POWER_EXPRESSIONS: ReadonlyArray<{ pattern: RegExp; name: string; emptyBody?: true }> = [
  { pattern: /\.WaitForExit\s*\(|\bReadKey\s*\(|\.WaitOne\s*\(|\bWait-[A-Za-z]+\b/i, name: "polecenie oczekujące" },
  { pattern: /\[(?:System\.)?Threading\.Thread\]::Sleep|\[(?:System\.)?Threading\.Tasks\.Task\]::Delay/i, name: "wstrzymanie wykonania" },
  { pattern: /::\s*(?:Sleep|Delay|SpinUntil|SpinWait|SpinOnce|Wait(?:All|Any|One)?|Yield)\b|\.(?:Join|Wait|WaitAll|WaitAny|WaitForInputIdle|WaitForConnection|WaitForPendingFinalizers|Sleep|GetResult|GetAwaiter)\s*\(|\bThreading\.|\b(?:SpinWait|ManualResetEvent\w*|AutoResetEvent|CountdownEvent|Semaphore\w*|Mutex|Timers\.Timer)\b/i, name: "wstrzymanie wykonania" },
  { pattern: /::\s*[($]|\.\s*\(\s*[^)]|\.\s*\$\w+\s*\(|\[type\]\s*[($\s]|-as\s+\[type\]|\bType\]::GetType\b|\bAdd-Type\b|\bReflection\.|\.(?:GetMethod|InvokeMember|GetType\s*\(\s*\)\s*\.\s*GetMethod)\b/i, name: "typ albo metoda wybierane nazwą wyliczaną" },
  { pattern: /\bwhile\s*\(\s*(?:\$true|-?\d+|-not\s+\$false|!\s*\$false|-?\d+\s*-(?:eq|ne|lt|gt|le|ge)\s*-?\d+)\s*\)|\bfor\s*\([^;()]{0,300};\s*;|\bfor\s*\([^;]{0,300};[^;]{0,300};\s*\)|\buntil\s*\(\s*(?:\$false|0)\s*\)/i, name: "pętla bez końca" },
  { pattern: /\b(?:while|for|foreach|until)\s*\((?:[^(){}]|\([^(){}]*\))*\)\s*\{\s*\}|(?:%|\bforeach(?:-object)?)\s*\{\s*\}|\bdo\s*\{\s*\}/i, name: "pętla zajęta bez polecenia w treści", emptyBody: true },
  { pattern: /\bBlockingCollection\b|\.(?:Try)?Take\s*\(|\.Connect(?:Async)?\s*\(|\b(?:WebClient|HttpClient|TcpClient|ClientWebSocket)\b/i, name: "odczyt blokujący albo połączenie bez limitu czasu" },
  { pattern: /\d\s*\.\.\s*\d{7,}|\d{7,}\s*\.\.\s*\d/, name: "pętla o bardzo dużej liczbie obrotów" },
  { pattern: /\b(?:Tcp|Http)Listener\b|\bUdpClient\b|\bNamedPipeServerStream\b|\.(?:Accept\w*|Receive\w*|GetContext|BeginGetContext|Listen)\s*\(|\[(?:System\.)?Console\]::(?:Read|In\b)/i, name: "nasłuch albo odczyt blokujący" },
  { pattern: /\b(?:while|until)\s*\([^)]{0,400}?(?:Test-Path|Get-Process|Test-Connection|Test-NetConnection|Invoke-WebRequest|Get-[J]ob)\b/i, name: "pętla odpytująca" },
];

/** Polecenie wstrzymujące podane w napisach wyrażenia PowerShell (`[Diagnostics.Process]::Start('/bin/sleep','4')`). */
const POWER_HIDDEN = /(?:^|[\s;|&!(){}=:,/])(?:sleep|usleep|snooze|start-sleep|timeout)(?:\.exe)?\s+(?:[-/]\w+\s+)*[\d.$]/i;

const POWER_LOOP = /\b(?:while|until|for|do)\b/i;
const POWER_CLOCK = /\bDateTime\w*\]|\bGet-Date\b|\bStopwatch\b|\bTickCount\w*|\.Elapsed\w*|\.HasExited\b|\.IsCompleted\b|\.IsAlive\b|\.Responding\b|\bGet-Uptime\b/i;

/** Pętla PowerShell, po której słowie pojawia się odczyt zegara albo stanu procesu; dwa przejścia liniowe zamiast jednego wzorca z nawrotami. */
function powerClockLoop(masked: string): string | null {
  const loop = POWER_LOOP.exec(masked);
  if (loop === null) return null;
  const clock = POWER_CLOCK.exec(masked.slice(loop.index));
  return clock === null ? null : (loop[0] + " … " + clock[0]).slice(0, 120);
}

/**
 * Pierwsze trafienie wzoru w tekście bez treści napisów. Reguła pustej treści pętli wymaga, aby treść była pusta
 * także w źródle: napis w treści jest wyrażeniem wypisującym wartość, a nie brakiem polecenia.
 */
function expressionMatch(rule: (typeof POWER_EXPRESSIONS)[number], line: CommandLine): string | null {
  if (rule.emptyBody !== true) return rule.pattern.exec(line.masked)?.[0] ?? null;
  for (const match of line.masked.matchAll(new RegExp(rule.pattern.source, rule.pattern.flags + "g"))) {
    const open = match.index + match[0].lastIndexOf("{");
    if (line.source.slice(open, match.index + match[0].length).trim() === match[0].slice(match[0].lastIndexOf("{")).trim()) return match[0];
  }
  return null;
}

function lineFindings(line: CommandLine, analysis: CommandAnalysis, findings: WaitingFinding[]): void {
  for (const loop of line.loops) {
    const name = loopFinding(loop, line, analysis);
    if (name !== null) findings.push({ kind: "waiting", name, fragment: loop.header.trim() });
  }
  if (line.dialect !== "powershell") return;
  for (const rule of POWER_EXPRESSIONS) {
    const match = expressionMatch(rule, line);
    if (match !== null) findings.push({ kind: "waiting", name: rule.name, fragment: match.slice(0, 120) });
  }
  const clocked = powerClockLoop(line.masked);
  if (clocked !== null) findings.push({ kind: "waiting", name: "pętla zajęta z warunkiem czasu albo stanu procesu", fragment: clocked });
  const hidden = POWER_HIDDEN.exec(line.source.replace(/(^|\s)#[^\n]*/g, "$1").replace(/["'`]/g, "").replace(/\s*,\s*/g, " "));
  if (hidden !== null && !/^\s*(?:Write-(?:Output|Host)|echo|Select-String)\b/i.test(line.source)) findings.push({ kind: "waiting", name: "polecenie wstrzymujące w wyrażeniu", fragment: hidden[0].trim() });
}

/** Ustalenia na gotowym rozbiorze polecenia (wspólnym z `inspectAnalysis`). */
function waitingOf(analysis: CommandAnalysis, maxSeconds: number = MAX_SECONDS, platform?: WaitingOptions["platform"]): WaitingFinding[] {
  const context: RuleContext = { analysis, maxSeconds, windows: platform !== "unix" };
  const findings: WaitingFinding[] = [];
  for (const invocation of analysis.invocations) {
    const name = invocationFinding(invocation, context);
    if (name !== null) findings.push({ kind: "waiting", name, fragment: invocation.fragment });
    const code = codeFinding(invocation);
    if (code !== null) findings.push(code);
  }
  for (const invocation of analysis.invocations) {
    const name = hiddenRule(invocation, context);
    if (name !== null) findings.push({ kind: "waiting", name, fragment: invocation.fragment });
  }
  const limit = findings.length === 0 ? limitFinding(context) : null;
  if (limit !== null) findings.push(limit);
  for (const line of analysis.lines) lineFindings(line, analysis, findings);
  for (const item of analysis.unresolved) findings.push({ kind: "unresolved", name: item.reason, fragment: item.fragment });
  return findings;
}

/** Wykrywa polecenia czekające i polecenia o nazwie programu nieustalonej statycznie na podstawie rozbioru składni. */
function inspectWaiting(command: string, dialect: CommandDialect = "bash", options: WaitingOptions = {}): WaitingFinding[] {
  return waitingOf(analyzeCommand(command, dialect, options), options.maxSeconds ?? MAX_SECONDS, options.platform);
}

/** Odrzuca polecenie czekające (`ERR waiting_command`) albo o nazwie programu nieustalonej statycznie (`ERR unresolved_program`). */
function denyWaiting(command: string, dialect: CommandDialect = "bash", options: WaitingOptions = {}): void {
  const finding = inspectWaiting(command, dialect, options)[0];
  if (finding === undefined) return;
  if (finding.kind === "waiting") {
    throw new ToolError("waiting_command", "Polecenie czekające (" + finding.name + ") jest odrzucane.", "Wynik każdego zadania w tle jest doręczany samoczynnie; nie odpytuj i nie wstrzymuj pracy.");
  }
  throw new ToolError("unresolved_program", "Polecenie odrzucone: " + finding.name + " — " + finding.fragment.slice(0, 120) + ".", "Podaj nazwę programu jawnie; strażnica ocenia wyłącznie polecenia o nazwie znanej przed uruchomieniem.");
}

export { inspectWaiting, waitingOf, denyWaiting, MAX_SECONDS, POWER_EXPRESSIONS };
export type { WaitingFinding, WaitingOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
