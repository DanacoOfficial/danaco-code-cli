// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: computer-access-guard (sektor guardów hooków Danaco Code).
// Odpowiedzialność: moduł stanowi guard dostępu do komputera, uruchamiany przez guard narzędzi
//   (grupa GUARD). Odmawia poleceń prowadzących do komputera: ssh, scp, sftp, rsync, sshfs oraz
//   programów pokrewnych, adresu w sieci WireGuard, nazwy klucza, znacznika drogi, dawnego tunelu
//   oraz narzędzi sterowania pulpitem. Dostęp przysługuje kontom z listy albo z profilu znacznika
//   i wyłącznie w sesji odblokowanej.
// Zależności: operacje systemu operacyjnego środowiska uruchomieniowego, moduł konfiguracji
//   zmiennych środowiskowych, warstwa uruchomienia hooków i komunikatów oraz pozostałe moduły
//   guardów (konfiguracja, wspólna warstwa guardów oraz znacznik sesji).
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { userInfo } from "node:os";
import { defineGroup, readGroup } from "../../../config/index.ts";
import { errorRepr } from "../hook-run.ts";
import type { HookMessages } from "../messages.ts";
import { pythonSplit, pythonStr, pythonStrip, pythonStripChars } from "../python-format.ts";
import { shellCommand } from "./config-guard.ts";
import { fragments, isRecord, lastPart, properCommand, pyMatch, pyRe, segments, translatePattern } from "./secrets-guard.ts";
import { configPath, hostPath } from "./host-slots.ts";
import type { EnvSource } from "../../../config/index.ts";
import type { GuardSystem } from "./secrets-guard.ts";

/** Grupa zmiennych GUARD_COMPUTER: plik rejestru urządzeń poszerzający wartości wbudowane. */
const GUARD_COMPUTER = defineGroup("GUARD_COMPUTER", {
  NODES_FILE: { kind: "optional" },
});
/** Zmienna DANACO_COMPUTER_NODES_FILE wskazuje rejestr urządzeń; ma pierwszeństwo przed DANACO_GUARD_COMPUTER_NODES_FILE. */
const COMPUTER_NODES = defineGroup("COMPUTER", {
  NODES_FILE: { kind: "optional" },
});
/** Położenie rejestru urządzeń względem katalogu głównego danych serwera (slot `DANACO_HOST_NEXUS_ROOT`). */
const NODES_RELATIVE_PATH = "danaco-services/danaco-diagnostic/config/danaco-vrack/nodes.json";
/** Położenie rejestru urządzeń względem katalogu konfiguracji produktu poza profilem `server`. */
const NODES_PRODUCT_FILE = "nodes.json";

/** Plik rejestru urządzeń: zmienna, slot serwera albo katalog konfiguracji produktu; brak pliku to brak uzupełnień. */
function nodesFile(env: EnvSource): string {
  return (
    readGroup(COMPUTER_NODES, env).NODES_FILE ||
    readGroup(GUARD_COMPUTER, env).NODES_FILE ||
    (hostPath("nexus", NODES_RELATIVE_PATH, env) || configPath(NODES_PRODUCT_FILE, env))
  );
}
/** Alias ssh komputera (także HostKeyAlias). */
const SSH_ALIAS = "danaco-official-pc";
/** Dawne aliasy usunięte z ssh_config, rozpoznawane dalej także z przedrostkiem. */
const FORMER_ALIASES: readonly string[] = ["komputer"];
/** Znaczniki drogi i klucza komputera. */
const MARKERS: readonly string[] = [
  "komputer-danaco-pc", "danaco-komputer-droga", "danaco-pc-route", "danaco-official-pc",
  "danaco-agent-danaco-official-pc",
];
/** Nazwa pliku klucza SSH komputera. */
const SSH_KEY = "komputer_ed25519";
/** Pula adresów urządzeń Danaco Official (10.77.0.10–10.77.0.49) jako liczby. */
const DEVICE_POOL: readonly [number, number] = [ipv4Number([10, 77, 0, 10]), ipv4Number([10, 77, 0, 49])];
/** Port starego odwrotnego tunelu. */
const OLD_TUNNEL_PORT = "2222";
/** Narzędzia sterujące pulpitem i przeglądarką Danaco Official. */
const COMPUTER_CONTROL_TOOLS = pyRe(String.raw`^mcp__(?:plugin_.+?_)?(?:computer-use|claude-in-chrome)__`);
/** Poprawna nazwa hosta z rejestru urządzeń. */
const HOST_NAME = pyRe(String.raw`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`);

/**
 * Opis programu zdalnego: litery opcji z wartością, rodzaj celu i czy po celu stoi polecenie
 * zdalne.
 */
type RemoteSpec = readonly [string, "pierwszy" | "wszystkie" | "specyfikacje", boolean];

/** Programy zdalnego dostępu. */
const REMOTE_COMMANDS: ReadonlyMap<string, RemoteSpec> = new Map<string, RemoteSpec>([
  ["ssh", ["BbcDEeFIiJLlmOopQRSWw", "pierwszy", true]],
  ["autossh", ["BbcDEeFIiJLlMmOopQRSWw", "pierwszy", true]],
  ["mosh", ["", "pierwszy", true]],
  ["sftp", ["BbcDFiJloPRSs", "pierwszy", false]],
  ["ssh-copy-id", ["ipFto", "wszystkie", false]],
  ["ssh-keyscan", ["fOpTt", "wszystkie", false]],
  ["scp", ["cDFiJloPSX", "specyfikacje", false]],
  ["rsync", ["e", "specyfikacje", false]],
  ["sshfs", ["op", "specyfikacje", false]],
]);
/** Opcje, których wartość może wskazywać hosta. */
const HOST_LETTERS = "JoeWLR";
/** Programy, które same łączą się przez ssh. */
const OTHER_REMOTE: ReadonlySet<string> = new Set([
  "parallel", "pdsh", "pssh", "ansible", "ansible-playbook", "ansible-console", "rclone", "unison", "borg", "restic", "fab",
]);
/** Programy, które nie otwierają połączeń. */
const NO_CONNECTIONS: ReadonlySet<string> = new Set([
  "echo", "printf", "ls", "stat", "test", "[", "[[", "grep", "egrep", "fgrep", "rg", "ag", "ugrep", "wc", "gh",
]);
/** Podpolecenia git łączące się z siecią. */
const NETWORK_GIT: ReadonlySet<string> = new Set([
  "clone", "fetch", "pull", "push", "ls-remote", "remote", "submodule", "archive",
]);
/** Polecenia, którym dokument here dostarcza dane, a nie kod do wykonania. */
const STDIN_DATA: ReadonlySet<string> = new Set([
  "cat", "tee", "sed", "dd", "cp", "install", "mail", "sendmail", "psql", "mysql", "mariadb", "sqlite3", "duckdb",
  "git", "patch", "ed", "ex", "jq", "yq", "diff", "wc", "sort", "tr", "grep", "rg", "cut", "sponge", "base64", "gpg",
  "echo", "printf", ":",
]);
/** Adres IPv4 w tekście. */
const IPV4_ADDRESS = pyRe(String.raw`(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])`, "g");
/** Stary tunel na adresie lokalnym. */
const OLD_TUNNEL = pyRe(
  String.raw`(?:127\.0\.0\.1|localhost|\[?::1\]?|0\.0\.0\.0)\s*[: ]\s*` + OLD_TUNNEL_PORT + String.raw`(?!\d)`,
  "i",
);
/** Port starego tunelu w opcji. */
const PORT_IN_OPTION = pyRe(String.raw`(?:\bport[\s=]+|(?:^|\s)-p\s*)` + OLD_TUNNEL_PORT + String.raw`(?!\d)`, "i");
/** Rozdzielniki słów wartości opcji. */
const SEPARATORS = pyRe(String.raw`[\s=,@:;'"|&()<>]+`);
/** Znacznik dokumentu here. */
const HERE_MARKER = pyRe(String.raw`(?<!<)<<(?!<)-?[ \t]*(['"]?)(\w+)\1`, "g");
/** Schemat adresu przed hostem. */
const URL_SCHEME = pyRe(String.raw`^[a-z][a-z0-9+.-]*://`, "i");
/** Wzmianka o komputerze w poleceniu przy usterce oceny. */
const EMERGENCY_MENTION = pyRe(String.raw`komputer|danaco-official-pc|10\.77\.`, "i");

/** Tryby decyzji znacznika sesji. */
const MODE_MARKER = "znacznik";
/** Tryb: sesja w zakresie bez znacznika. */
const MODE_NONE = "brak-znacznika";
/** Tryb: rozstrzygnięcie według listy kont. */
const MODE_ACCOUNT = "konto";

/** Adresy, aliasy, znaczniki i wzorzec kodu zdalnego komputera. */
interface ProtectedValues {
  addresses: ReadonlySet<number>;
  aliases: ReadonlySet<string>;
  markers: RegExp;
  remoteCode: RegExp;
}

/** Zależności odczytu rejestru urządzeń: środowisko, odczyt pliku i wyjście błędów. */
interface ProtectedDeps {
  env: Record<string, string | undefined>;
  system: Pick<GuardSystem, "readText">;
  stderr: (line: string) => void;
}

function ipv4Number(octets: readonly number[]): number {
  return ((octets[0] ?? 0) * 2 ** 24) + ((octets[1] ?? 0) << 16) + ((octets[2] ?? 0) << 8) + (octets[3] ?? 0);
}

/** Analizuje adres IPv4 ściśle jak `ipaddress.IPv4Address`; błąd zgłasza wyjątkiem. */
function parseIpv4Address(text: string): number {
  if (!text) throw new RangeError("Address cannot be empty");
  const parts = text.split(".");
  if (parts.length !== 4) throw new RangeError("Expected 4 octets in " + JSON.stringify(text));
  const octets = parts.map((part) => {
    if (!/^[0-9]{1,3}$/.test(part)) throw new RangeError("Only decimal digits permitted in " + JSON.stringify(part));
    if (part.length > 1 && part.startsWith("0")) throw new RangeError("Leading zeros are not permitted");
    const value = Number(part);
    if (value > 255) throw new RangeError("Octet " + String(value) + " exceeds 255");
    return value;
  });
  return ipv4Number(octets);
}

/** Czy liczba jest maską sieci (jedynki, potem zera) albo maską hosta (zera, potem jedynki). */
function isMask(value: number): boolean {
  const inverted = 2 ** 32 - 1 - value;
  const contiguous = (bits: number): boolean => ((bits + 1) & bits) === 0 || bits === 2 ** 32 - 1;
  return contiguous(inverted) || contiguous(value);
}

/**
 * Zwraca adres z zapisu interfejsu (`adres`, `adres/prefiks`, `adres/maska`), jak
 * `IPv4Interface(…).ip`.
 */
function parseIpv4Interface(text: string): number {
  const parts = text.split("/");
  if (parts.length > 2) throw new RangeError("Only one '/' permitted in " + JSON.stringify(text));
  const address = parseIpv4Address(parts[0] ?? "");
  if (parts.length === 2) {
    const prefix = parts[1] ?? "";
    if (/^[0-9]+$/.test(prefix)) {
      if (Number(prefix) > 32) throw new RangeError(JSON.stringify(prefix) + " is not a valid netmask");
    } else if (!isMask(parseIpv4Address(prefix))) {
      throw new RangeError(JSON.stringify(prefix) + " is not a valid netmask");
    }
  }
  return address;
}

/** Zwraca napisy wartości pola: napis albo napisy z listy. */
function texts(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.filter((element): element is string => typeof element === "string");
  return [];
}

function textRepr(text: string): string {
  const quote = text.includes("'") && !text.includes('"') ? '"' : "'";
  return quote + text.replaceAll("\\", "\\\\").replaceAll("\n", "\\n").replaceAll(quote, "\\" + quote) + quote;
}

/**
 * Odczytuje wpisy urządzeń z rejestru; brak pliku daje listę pustą, usterka także i wiersz błędu.
 */
function devices(path: string, deps: ProtectedDeps): Record<string, unknown>[] {
  // Pusta ścieżka oznacza brak rejestru urządzeń: guard używa wyłącznie wartości wbudowanych.
  if (path === "") return [];
  let data: unknown;
  try {
    data = JSON.parse(deps.system.readText(path));
  } catch (error) {
    const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
    if (code === "ENOENT") return [];
    const description = error instanceof Error ? error.message : String(error);
    deps.stderr(`[danaco-guard] ${path} nieczytelny (${description}); guard używa wartości wbudowanych`);
    return [];
  }
  const entries = isRecord(data) ? data["urzadzenia_danaco_official"] : undefined;
  return Array.isArray(entries) ? entries.filter(isRecord) : [];
}

/** Ucieka znaki specjalne jak `re.escape` Pythona (wynik w składni Pythona). */
function pythonEscape(text: string): string {
  return text.replace(/[()[\]{}?*+\-|^$\\.&~# \t\n\r\v\f]/g, "\\$&");
}

/**
 * Porządkuje nazwy od najdłuższej, z zachowaniem kolejności równych (jak `sorted(…,
 * reverse=True)`).
 */
function longestFirst(names: Iterable<string>): string[] {
  return Array.from(names).sort((a, b) => Array.from(b).length - Array.from(a).length);
}

/** Zwraca wartości chronione: wbudowane i uzupełnienia z rejestru urządzeń. */
function loadProtected(deps: ProtectedDeps, path?: string): ProtectedValues {
  const file = path ?? nodesFile(deps.env);
  const addresses = new Set<number>();
  const aliases = new Set<string>([SSH_ALIAS, ...FORMER_ALIASES]);
  const markers = new Set<string>(MARKERS);
  for (const entry of devices(file, deps)) {
    for (const address of texts(entry["adres"])) {
      try {
        addresses.add(parseIpv4Interface(address));
      } catch {
        deps.stderr(`[danaco-guard] ${file}: pominięto adres ${textRepr(address)}`);
      }
    }
    for (const name of texts(entry["alias_ssh"])) {
      if (pyMatch(HOST_NAME, name)) aliases.add(name.toLowerCase());
      else deps.stderr(`[danaco-guard] ${file}: pominięto alias ${textRepr(name)}`);
    }
    for (const name of texts(entry["host_key_alias"])) {
      if (pyMatch(HOST_NAME, name)) markers.add(name);
      else deps.stderr(`[danaco-guard] ${file}: pominięto HostKeyAlias ${textRepr(name)}`);
    }
  }
  const markerNames = longestFirst(markers).map(pythonEscape).join("|");
  const aliasNames = longestFirst(aliases).map(pythonEscape).join("|");
  const markerSource = String.raw`(?<![\w-])(?:` + markerNames + String.raw`)(?!\w)|` + pythonEscape(SSH_KEY) + String.raw`(?!\.pub)`;
  const remoteSource =
    String.raw`\b(?:ssh|scp|sftp|rsync|sshfs|sshpass|autossh|mosh)(?:\.exe)?\b[^\n;|&]*?(?<![\w./-])(?:` +
    aliasNames +
    String.raw`)(?![\w/-])`;
  return {
    addresses,
    aliases,
    markers: new RegExp(translatePattern(markerSource), "iu"),
    remoteCode: new RegExp(translatePattern(remoteSource), "iu"),
  };
}

function processAccount(lookup: () => { uid: number; name?: string } = defaultAccountLookup): string {
  const found = lookup();
  return found.name || `uid-${found.uid}`;
}

function defaultAccountLookup(): { uid: number; name?: string } {
  const uid = typeof process.geteuid === "function" ? process.geteuid() : -1;
  try {
    return { uid, name: userInfo().username };
  } catch {
    return { uid };
  }
}

function withoutComments(text: string): string {
  const result: string[] = [];
  let quote = "";
  let index = 0;
  while (index < text.length) {
    let char = text[index] ?? "";
    if (quote) {
      if (char === "\\" && quote === '"' && index + 1 < text.length) {
        result.push(char);
        index++;
        char = text[index] ?? "";
      } else if (char === quote) {
        quote = "";
      }
    } else if (char === "'" || char === '"') {
      quote = char;
    } else if (char === "\\" && index + 1 < text.length) {
      result.push(char);
      index++;
      char = text[index] ?? "";
    } else if (char === "#" && (index === 0 || " \t\n;&|(".includes(text[index - 1] ?? "x"))) {
      while (index < text.length && text[index] !== "\n") index++;
      continue;
    }
    result.push(char);
    index++;
  }
  return result.join("");
}

/** Czy pozycja wiersza leży wewnątrz cudzysłowu. */
function inQuotes(line: string, position: number): boolean {
  let quote = "";
  let index = 0;
  while (index < position) {
    const char = line[index] ?? "";
    if (quote) {
      if (char === "\\" && quote === '"') index++;
      else if (char === quote) quote = "";
    } else if (char === "'" || char === '"') {
      quote = char;
    } else if (char === "\\") {
      index++;
    }
    index++;
  }
  return Boolean(quote);
}

/** Opcje z wartościami, słowa pozycyjne i polecenie zdalne po celu. */
type ParsedRemote = [[string, string][], string[], string[]];

/**
 * Dzieli argumenty polecenia zdalnego na opcje z wartościami, słowa pozycyjne i polecenie po
 * celu.
 */
function parseValue(args: string[], letters: string, commandAfterTarget: boolean): ParsedRemote {
  const options: [string, string][] = [];
  const positional: string[] = [];
  let onlyPositional = false;
  let index = 0;
  while (index < args.length) {
    const arg = args[index] ?? "";
    index++;
    if (!onlyPositional && arg === "--") {
      onlyPositional = true;
    } else if (!onlyPositional && arg.startsWith("--")) {
      const body = arg.slice(2);
      const equals = body.indexOf("=");
      const name = equals >= 0 ? body.slice(0, equals) : body;
      let value = equals >= 0 ? body.slice(equals + 1) : "";
      if (name === "rsh") {
        if (equals < 0 && index < args.length) {
          value = args[index] ?? "";
          index++;
        }
        options.push(["e", value]);
      }
    } else if (!onlyPositional && arg.startsWith("-") && Array.from(arg).length > 1) {
      const chars = Array.from(arg);
      for (let position = 1; position < chars.length; position++) {
        const letter = chars[position] ?? "";
        if (letters.includes(letter)) {
          let value = chars.slice(position + 1).join("");
          if (!value && index < args.length) {
            value = args[index] ?? "";
            index++;
          }
          options.push([letter, value]);
          break;
        }
      }
    } else if (commandAfterTarget && positional.length > 0) {
      return [options, positional, [arg, ...args.slice(index)]];
    } else {
      positional.push(arg);
    }
  }
  return [options, positional, []];
}

function programName(word: string): string {
  const name = lastPart(pythonStripChars(word, "'\"")).toLowerCase();
  return name.endsWith(".exe") ? name.slice(0, -4) : name;
}

/** Czy dokument here z wiersza trafia do powłoki lub interpretera (jego treść się wykonuje). */
function readsCodeFromStdin(line: string): boolean {
  for (const words of segments(line)) {
    const command = properCommand(words);
    if (command.length === 0) continue;
    const program = programName(command[0] ?? "");
    if (program === "ssh") {
      const rest = parseValue(command.slice(1), REMOTE_COMMANDS.get("ssh")?.[0] ?? "", true)[2];
      if (rest.length === 0) return true;
      const remote = properCommand([...pythonSplit(pythonStripChars(rest[0] ?? "", "'\"")), ...rest.slice(1)]);
      if (remote.length === 0 || !STDIN_DATA.has(programName(remote[0] ?? ""))) return true;
    } else if (!STDIN_DATA.has(program)) {
      return true;
    }
  }
  return false;
}

/**
 * Zwraca polecenie bez treści dokumentów here oraz treści, które powłoka albo interpreter wykona.
 */
function splitHereDocuments(text: string): [string, string[]] {
  const lines = text.split("\n");
  const kept: string[] = [];
  const executed: string[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? "";
    kept.push(line);
    index++;
    for (const found of line.matchAll(HERE_MARKER)) {
      if (inQuotes(line, found.index)) continue;
      let end: number | null = null;
      for (let next = index; next < lines.length; next++) {
        if (pythonStrip(lines[next] ?? "") === found[2]) {
          end = next;
          break;
        }
      }
      if (end === null) continue;
      if (readsCodeFromStdin(line)) executed.push(lines.slice(index, end).join("\n"));
      index = end + 1;
    }
  }
  return [kept.join("\n"), executed];
}

/** Dzieli tekst na słowa po rozdzielnikach. */
function tokens(text: string): string[] {
  return text.split(SEPARATORS).filter((token) => token);
}

/** Czy nazwa jest aliasem komputera (także z przedrostkiem dawnego aliasu albo po `-J`). */
function isAlias(name: string, values: ProtectedValues): boolean {
  let lowered = name.toLowerCase();
  if (lowered.startsWith("-j")) lowered = lowered.slice(2);
  return !lowered.includes("/") && (values.aliases.has(lowered) || [SSH_ALIAS, ...FORMER_ALIASES].some((alias) => lowered.startsWith(alias)));
}

function hostFromTarget(target: string): string {
  const bare = pythonStripChars(target, "'\"").replace(URL_SCHEME, "");
  const host = bare.slice(bare.lastIndexOf("@") + 1);
  return host.split(/[:/]/)[0] ?? "";
}

/** Zwraca wartość cyfry dziesiętnej Unicode (jak w `int()` Pythona) albo -1. */
function digitValue(char: string): number {
  const code = char.codePointAt(0) ?? 0;
  if (!/\p{Nd}/u.test(char)) return -1;
  let start = code;
  while (start > 0 && /\p{Nd}/u.test(String.fromCodePoint(start - 1))) start--;
  return (code - start) % 10;
}

function pythonInt(text: string, base: number): number {
  let value = 0;
  for (const char of text) {
    const digit = digitValue(char);
    if (digit < 0 || digit >= base) return Number.NaN;
    value = value * base + digit;
  }
  return value;
}

/**
 * Zwraca pierwszy adres IPv4 tekstu należący do urządzeń Danaco Official (także z zerami
 * wiodącymi).
 */
function computerAddress(text: string, values: ProtectedValues): string | null {
  for (const found of text.matchAll(IPV4_ADDRESS)) {
    const candidate = found[0];
    const parts = candidate.split(".");
    const bases = [10];
    if (parts.some((part) => Array.from(part).length > 1 && part.startsWith("0"))) bases.push(8);
    for (const base of bases) {
      const numbers = parts.map((part) => pythonInt(part, base));
      if (numbers.some((number) => Number.isNaN(number))) continue;
      if (numbers.some((number) => number > 255)) continue;
      const address = ipv4Number(numbers);
      if ((DEVICE_POOL[0] <= address && address <= DEVICE_POOL[1]) || values.addresses.has(address)) return candidate;
    }
  }
  return null;
}

/** Ocenia tekst: znacznik, adres, stary tunel i (opcjonalnie) kod zdalny z aliasem. */
function evaluateText(text: string, values: ProtectedValues, program: string, messages: HookMessages, withAlias = true): string | null {
  const marker = values.markers.exec(text);
  if (marker) return messages.text("guard.computer.marker", { program, marker: marker[0] });
  const address = computerAddress(text, values);
  if (address) return messages.text("guard.computer.address", { program, address });
  if (OLD_TUNNEL.test(text)) return messages.text("guard.computer.old_tunnel_port", { program, port: OLD_TUNNEL_PORT });
  if (withAlias && values.remoteCode.test(text)) return messages.text("guard.computer.remote_alias", { program });
  return null;
}

/** Czy opcja wskazuje port starego tunelu. */
function oldTunnelPort(letter: string, value: string): boolean {
  if (letter === "p" || letter === "P") return pythonStrip(value) === OLD_TUNNEL_PORT;
  return (letter === "o" || letter === "e") && PORT_IN_OPTION.test(value);
}

/** Ocenia program zdalnego dostępu: opcje, cele i niecytowane polecenie zdalne. */
function evaluateRemote(program: string, args: string[], values: ProtectedValues, messages: HookMessages): string | null {
  const [letters, kind, commandAfterTarget] = REMOTE_COMMANDS.get(program) ?? ["", "pierwszy", false];
  const [options, positional, rest] = parseValue(args, letters, commandAfterTarget);
  for (const [letter, value] of options) {
    if (oldTunnelPort(letter, value))
      return messages.text("guard.computer.old_tunnel_option", { program, port: OLD_TUNNEL_PORT });
    if (HOST_LETTERS.includes(letter) && tokens(value).some((token) => isAlias(token, values)))
      return messages.text("guard.computer.host_option", { program, option: letter, value });
  }
  let targets: string[];
  if (kind === "specyfikacje") targets = positional.filter((word) => word.includes(":"));
  else if (kind === "pierwszy") targets = positional.slice(0, 1);
  else targets = positional;
  for (const target of targets)
    if (isAlias(hostFromTarget(target), values)) return messages.text("guard.computer.target", { program, target });
  if (rest.length > 0 && !(rest[0] ?? "").includes(" ")) return evaluateSegment(rest, values, messages);
  return null;
}

/** Ocenia jedno polecenie (listę słów). */
function evaluateSegment(words: string[], values: ProtectedValues, messages: HookMessages): string | null {
  const command = properCommand(words);
  if (command.length === 0) return null;
  const program = programName(command[0] ?? "");
  const args = command.slice(1);
  if (NO_CONNECTIONS.has(program) || (program === "git" && !args.some((arg) => NETWORK_GIT.has(arg)))) return null;
  const remote = REMOTE_COMMANDS.has(program);
  const reason = evaluateText(command.join(" "), values, program, messages, !(remote || program === "sshpass"));
  if (reason) return reason;
  if (remote) return evaluateRemote(program, args, values, messages);
  if (program === "sshpass") {
    for (let index = 0; index < args.length; index++)
      if (REMOTE_COMMANDS.has(programName(args[index] ?? ""))) return evaluateSegment(args.slice(index), values, messages);
  }
  if (OTHER_REMOTE.has(program) || program === "git") {
    for (const token of tokens(args.join(" ")))
      if (isAlias(token, values)) return messages.text("guard.computer.remote_tool_target", { program, target: token });
  }
  return null;
}

/** Zwraca powód odmowy dla polecenia powłoki albo `null`. */
function evaluateCommand(command: string, values: ProtectedValues, messages: HookMessages): string | null {
  const [text, executed] = splitHereDocuments(command);
  for (const fragment of fragments(withoutComments(text))) {
    for (const words of segments(fragment)) {
      const reason = evaluateSegment(words, values, messages);
      if (reason) return reason;
    }
  }
  for (const content of executed) {
    const reason =
      evaluateText(withoutComments(content), values, "dokument here", messages) || evaluateCommand(content, values, messages);
    if (reason) return reason;
  }
  return null;
}

/**
 * Kontekst oceny wywołania: komunikaty, odczyt rejestru urządzeń i opcjonalne wartości chronione.
 */
interface ComputerContext extends ProtectedDeps {
  messages: HookMessages;
  protectedValues?: ProtectedValues;
}

/** Ocenia wywołanie narzędzia; wartości chronione wczytuje z rejestru, gdy nie są podane. */
function evaluate(tool: string, input: Record<string, unknown>, context: ComputerContext): string | null {
  const command = shellCommand(tool, input);
  if (!command) return null;
  return evaluateCommand(command, context.protectedValues ?? loadProtected(context), context.messages);
}

/** Ocenia wywołanie tak, by usterka oceny nie otworzyła drogi do komputera. */
function evaluateEmergency(
  tool: string,
  input: Record<string, unknown>,
  context: ComputerContext,
  evaluator: typeof evaluate = evaluate,
): string | null {
  try {
    return evaluator(tool, input, context);
  } catch (error) {
    const command = shellCommand(tool, input) || "";
    if (EMERGENCY_MENTION.test(command)) return context.messages.text("guard.computer.evaluation_failed", { error: errorRepr(error) });
    context.stderr(context.messages.text("guard.computer.guard_error", { error: errorRepr(error) }));
    return null;
  }
}

/** Rozstrzygnięcie znacznika sesji: tryb, zakres i treść znacznika. */
interface SessionDecision {
  mode: string;
  scope: string | null;
  marker: Record<string, unknown> | null;
}

/** Dostęp do znacznika sesji (moduł `session_marker` części pierwszej). */
interface SessionMarkerPort {
  decision(): SessionDecision;
  computerAccess(account: string, decision: SessionDecision): boolean;
}

/** Zależności decyzji: kontekst oceny, znacznik sesji, listy kont i opcjonalna ocena (testy). */
interface DecisionDeps extends ComputerContext {
  sessionMarker: SessionMarkerPort;
  accounts: { computerAccess(): readonly string[] };
  evaluator?: typeof evaluate;
}

/**
 * Zwraca powód odmowy wywołania narzędzia przez konto w sesji (odblokowanej albo nie) albo
 * `null`.
 */
function decision(
  tool: string,
  input: Record<string, unknown>,
  account: string,
  sessionUnlocked: boolean,
  deps: DecisionDeps,
): string | null {
  const msg = (key: string, values: Record<string, string> = {}): string => deps.messages.text(key, values);
  const session = deps.sessionMarker.decision();
  const hasAccess = deps.sessionMarker.computerAccess(account, session);
  if (hasAccess && sessionUnlocked) return null;
  const reason = pyMatch(COMPUTER_CONTROL_TOOLS, tool)
    ? msg("guard.computer.control_tool", { tool })
    : evaluateEmergency(tool, input, deps, deps.evaluator);
  if (!reason) return null;
  let ending: string;
  if (hasAccess) ending = msg("guard.computer.needs_password");
  else if (session.mode === MODE_MARKER) ending = msg("guard.computer.profile_denied", { profile: pythonStr(session.marker?.["profile"]) });
  else if (session.mode === MODE_NONE) ending = msg("guard.computer.no_marker");
  else {
    const allowed = deps.accounts.computerAccess().join(", ");
    ending = msg("guard.computer.account_denied", { account, accounts: allowed || msg("guard.computer.none") });
  }
  return msg("guard.computer.prefix", { reason, ending });
}

/**
 * Wiąże konto procesu i decyzję z zależnościami, w kształcie oczekiwanym przez guard narzędzi.
 */
function bindComputerAccessGuard(
  deps: DecisionDeps,
  lookup: () => { uid: number; name?: string } = defaultAccountLookup,
): {
  processAccount(): string;
  decision(tool: string, input: Record<string, unknown>, account: string, unlocked: boolean): string | null;
} {
  return {
    processAccount: () => processAccount(lookup),
    decision: (tool, input, account, unlocked) => decision(tool, input, account, unlocked, deps),
  };
}

export {
  GUARD_COMPUTER,
  SSH_ALIAS,
  FORMER_ALIASES,
  MARKERS,
  SSH_KEY,
  OLD_TUNNEL_PORT,
  REMOTE_COMMANDS,
  MODE_MARKER,
  MODE_NONE,
  MODE_ACCOUNT,
  parseIpv4Interface,
  loadProtected,
  processAccount,
  withoutComments,
  inQuotes,
  parseValue,
  programName,
  readsCodeFromStdin,
  splitHereDocuments,
  tokens,
  isAlias,
  hostFromTarget,
  computerAddress,
  evaluateText,
  evaluateRemote,
  evaluateSegment,
  evaluateCommand,
  evaluate,
  evaluateEmergency,
  decision,
  bindComputerAccessGuard,
};
export type { ProtectedValues, ProtectedDeps, ComputerContext, SessionDecision, SessionMarkerPort, DecisionDeps };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
