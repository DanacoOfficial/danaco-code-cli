// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: embedded (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł analizuje kod przekazywany interpreterom osadzonym w celu wykrycia treści
//   nieodpowiedniej do uruchomienia na pierwszym planie: wstrzymań, pętli bez końca, zajętego
//   oczekiwania, nasłuchu i połączeń sieciowych oraz treści o nazwie wyliczanej dynamicznie. Rozpoznaje
//   także polecenia uruchamiane z kodu, w tym złożone z łączonych napisów i zapisane kodami znaków.
// Zależności: brak zależności od innych modułów sektora; moduł operuje wyłącznie na treści kodu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/** Ustalenie w kodzie wbudowanym interpretera: wstrzymanie albo treść nieustalona statycznie. */
interface CodeFinding {
  kind: "waiting" | "unresolved";
  name: string;
}

/** Polecenia uruchamiane z kodu: `commands` znane dosłownie, `dynamic` — liczba wywołań z wartością wyliczaną. */
interface CodeLaunches {
  commands: string[];
  dynamic: boolean;
}

const ESCAPE = /\\(?:x([0-9a-fA-F]{2})|u\{?([0-9a-fA-F]{4,6})\}?|([0-3]?[0-7]{2}))/g;
const ADJACENT = /(["'`])\s?(?:\+|\.{1,2}|~)?\s?\1/g;
const MIXED_ADJACENT = /["'`]\s?(?:\+|\.{1,2}|~)\s?["'`]/g;
/** Najdłuższy odcinek jednego wiersza badany jednym wzorcem; granica utrzymuje ocenę w czasie liniowym. */
const SPAN = "{0,300}";

/** Zapis znaków kodami (`\x73`, `\u0073`, `\163`) zamieniony na znaki. */
function decodeEscapes(code: string): string {
  return code.replace(ESCAPE, (_match, hex: string | undefined, unicode: string | undefined, octal: string | undefined) => {
    const value = hex !== undefined ? Number.parseInt(hex, 16) : unicode !== undefined ? Number.parseInt(unicode, 16) : Number.parseInt(octal ?? "0", 8);
    return value > 0 && value < 0x110000 ? String.fromCodePoint(value) : " ";
  });
}

/** Ciągi białych znaków zwinięte do jednego znaku: wzorce z odstępami opcjonalnymi nie wracają po długim ciągu spacji. */
function squeeze(code: string): string {
  return code.replace(/\s+/g, (run) => (run.includes("\n") ? "\n" : " "));
}

/** Sąsiednie napisy połączone w jeden: `"sl"+"eep"` staje się `"sleep"`. */
function joinLiterals(code: string): string {
  let text = squeeze(decodeEscapes(code));
  for (let round = 0; round < 6; round += 1) {
    const next = text.replace(ADJACENT, "").replace(MIXED_ADJACENT, "");
    if (next === text) break;
    text = next;
  }
  return text;
}

/** Kod po połączeniu napisów i zdjęciu cudzysłowów: nazwa złożona z części jest widoczna jako jedno słowo. */
function foldCode(code: string): string {
  return joinLiterals(code).replace(/["'`]/g, "");
}

const PAUSE = "wstrzymanie w kodzie wbudowanym";
const ENDLESS = "pętla bez końca w kodzie wbudowanym";
const LISTEN = "nasłuch gniazda w kodzie wbudowanym";
const WAITING_WORDS: ReadonlyArray<{ pattern: RegExp; name: string }> = [
  { pattern: /sleep|\bsnooze\b|\bdelay\s*\(|\bDelay\b/i, name: PAUSE },
  { pattern: /\bset(?:Timeout|Interval)\b|timers\/promises|\bAtomics\.wait\b|\bscheduler\.(?:wait|postTask)\b/, name: PAUSE },
  { pattern: /\bselect\s*[.(]|\bselect\s+undef\b|\b(?:stream|socket)_select\b|\bIO\.select\b|\bepoll\b|\.poll\s*\(/, name: PAUSE },
  { pattern: /\bsignal\.pause\b|\bpause\s*\(|\bsig(?:wait\w*|timedwait|suspend)\b|\balarm\s*\(/, name: PAUSE },
  { pattern: /\.wait\s*\(|\bwait(?:pid|For\w*|_for)?\s*\(|\bEvent\s*\(\s*\)|\.acquire\s*\(|\b(?:threading|Thread|SpinWait|Condition|Semaphore|Barrier)\b/, name: PAUSE },
  { pattern: /\bafter\s+(?:\d|\$|\[)|\bvwait\b|\btkwait\b/, name: PAUSE },
  { pattern: /\bSIG(?:STOP|TSTP|TTIN|TTOU)\b|\bkill\w*\s*\(?[^)\n;]{0,80}\b(?:STOP|TSTP|19|20)\b/, name: "sygnał wstrzymania procesu w kodzie wbudowanym" },
  { pattern: /\b(?:queue\.\w*Queue|Queue\.new|SizedQueue|multiprocessing\.\w*Queue|asyncio\.Queue|BlockingCollection|mkfifo)\b|\b[Qq]ueue\b[^\n]{0,120}\.(?:get|pop|shift|deq|take)\s*\(/, name: "odczyt blokujący w kodzie wbudowanym" },
  { pattern: /\bsocket\.(?:create_connection|socket|socketpair)\b|\bIO::Socket\b|\bTCPSocket\b|\bUDPSocket\b|\bnet\.(?:connect|createConnection|Socket)\b|\bfsockopen\b|\bstream_socket_client\b|\/dev\/(?:tcp|udp)\/|\bDeno\.connect\b|\bBun\.connect\b/, name: "połączenie gniazda w kodzie wbudowanym" },
  { pattern: /\.(?:accept|recv|recvfrom|listen)\s*\(|\b(?:createServer|TCPServer|HTTPServer|serve_forever|WEBrick|socketserver|SimpleHTTPServer|BaseHTTPServer)\b|\bhttp\.server\b|\b(?:Deno|Bun)\.serve\b/, name: LISTEN },
  { pattern: /\bfs\.watch\w*|\.watch(?:File)?\s*\(|\bwatch(?:File)?\s*\(|\b(?:chokidar|watchdog|inotify\w*|pyinotify|FileSystemWatcher)\b|\bDeno\.watchFs\b/, name: "obserwacja plików w kodzie wbudowanym" },
  { pattern: /\bwhile\s*\(?\s*(?:True|true|1|!\s*(?:0|false|False)|not\s+(?:0|False))\s*\)?\s*(?:[:{;]|do\b|$)|\bfor\s*\(\s*;\s*;\s*\)|\bloop\s+(?:do\b|\{)|\bfor\s*\{|\buntil\s*\(?\s*(?:false|0|nil)\b|\bwhile\s*\(\s*\)/m, name: ENDLESS },
  { pattern: /\b(?:while|until)\b[\s(]*-?[\d.]+\s*(?:[<>]=?|[!=]==?|-(?:eq|ne|lt|gt|le|ge)\b)\s*-?[\d.]+\s*\)?\s*(?:[:{;]|do\b|$)/m, name: ENDLESS },
  { pattern: new RegExp("\\bfor\\s*\\([^;()\\n]" + SPAN + ";\\s*;|\\bitertools\\.(?:count|cycle|repeat)\\b|(?<![.\\w])(?:count|cycle)\\s*\\(\\s*\\)|\\biter\\s*\\(\\s*\\w+\\s*,|\\.cycle\\b|\\bloop\\s*\\{|\\(\\s*1\\s*\\.\\.\\s*\\)|\\bStream\\.(?:iterate|generate|cycle)\\b|\\bFloat::INFINITY\\b|\\bmath\\.inf\\b|\\bfloat\\s*\\(\\s*inf"), name: ENDLESS },
  { pattern: new RegExp("(?:^|[;{)\\n])\\s?(?:while|until)\\s*\\((?:[^()\\n]|\\([^()\\n]{0,80}\\))" + SPAN + "\\)\\s*(?:;|\\{\\s*\\})|\\b(?:while|until)\\s*\\{[^{}\\n]" + SPAN + "\\}\\s*\\{\\s*\\}|(?:^|[;{}\\n])\\s*(?:1|\\(\\s*\\)|\\{\\s*\\})\\s+(?:while|until)\\b|\\bwhile\\b[^\\n:;{]" + SPAN + ":\\s*(?:pass|continue|\\.\\.\\.)(?![\\w.])"), name: "pętla zajęta bez polecenia w treści w kodzie wbudowanym" },
  { pattern: new RegExp("\\b(?:while|for|until|range|times|upto|step|repeat)\\b[^\\n;{]" + SPAN + "(?:\\d{8,}|\\d\\s*\\*\\*\\s*\\d|\\d[eE]\\+?\\d)"), name: "pętla o bardzo dużej liczbie obrotów w kodzie wbudowanym" },
];

const HUGE_ASSIGNED = /=\s*(?:\d{8,}|\d+\s*\*\*\s*\d+|\d(?:\.\d+)?[eE]\+?\d{1,3}|\d{1,3}(?:_\d{3}){2,})(?![\w.])/;
const ITERATION = /\b(?:while|for|until|range|times|upto|step|repeat|sum|each|loop|foreach|seq)\b/;
const NETWORK = /\burlopen\s*\(|\burllib\b|\brequests\.\w+\s*\(|\bhttpx?\.(?:get|post|request|client)\b|\bfetch\s*\(|\bhttps?\.(?:get|request)\s*\(|\bNet::HTTP\b|\bopen-uri\b|\bURI\.open\b|\bHTTP::Tiny\b|\bLWP\b|\bfile_get_contents\s*\(\s*https?:|\bcurl_exec\b|\baxios\b|\bWebSocket\b|\bXMLHttpRequest\b|\bftplib\b|\bsmtplib\b|\bparamiko\b|\btelnetlib\b/;
const NETWORK_LIMIT = /timeout|AbortSignal|deadline/i;

const LOOP_HEAD = "\\b(?:while|until|for)\\b[^\\n:]" + SPAN + "?(?:";
const CLOCK_WORD = /\bDate\.now\b|\bnew\s+Date\b|\b(?:performance|process)\.(?:now|hrtime|uptime)\b|\bhrtime\b|\btime\.(?:time|monotonic|perf_counter|process_time|clock)\w*\b|\b(?:perf_counter|monotonic|time_ns|systime|microtime|clock_gettime|gettimeofday|os\.clock|os\.time|Time\.now|Sys\.time)\b|\btime\s*\(\s*\)|(?<![.\w$])time\s*[<>+-]|[<>]=?\s*time\b|\.(?:now|utcnow|today)\s*\(|\bclock\s+(?:seconds|milliseconds|clicks|microseconds)\b|\b[Ss]topwatch\b|\bdate\s*\+\s*%|\bdate\b[^\n]{0,60}\bgetline\b|\bgetline\b[^\n]{0,60}\b(?:date|uptime)\b|\buptime\b[^\n]{0,60}\bgetline\b|\/proc\/uptime|\bstrftime\s*\(/;

/** Pętla, której warunek odczytuje zegar: zajęte oczekiwanie do wyznaczonej chwili. */
const BUSY_CLOCK = new RegExp(LOOP_HEAD + CLOCK_WORD.source + ")");
/** Odczyt zegara ukryty pod własną nazwą funkcji (`const d = () => Date.now()`), używany potem w warunku pętli. */
const CLOCK_ALIAS = new RegExp("=\\s*(?:\\(\\s*\\)\\s*=>|function\\b|lambda\\s*:|sub\\s*\\{|->)[^\\n;]{0,60}?(?:" + CLOCK_WORD.source + ")|=\\s*(?:Date\\.now|time\\.(?:time|monotonic|perf_counter)|performance\\.now)\\s*(?:[;\\n,]|$)");
const LOOP_WORD = /\b(?:while|until|for)\b/;

const DYNAMIC_CODE: ReadonlyArray<{ pattern: RegExp; name: string }> = [
  { pattern: /(?<![.\w])(?:eval|exec|execfile|Function|__import__|import_module|instance_eval|class_eval|module_eval|call_user_func(?:_array)?|create_function|loadstring|load|dofile|uplevel)\s*\(\s*(?!["'`)\s])/, name: "kod wykonywany z wartości wyliczanej" },
  { pattern: /(?<![.\w])(?:getattr|__getattribute__)\s*\(\s*[^,()]{0,200},\s*(?!["'`:])|\b(?:send|public_send|__send__)\s*\(\s*(?!["'`:)])/, name: "funkcja wybierana nazwą wyliczaną" },
  { pattern: /\b(?:globalThis|global|window|self|process|module|require|__builtins__|__dict__|globals\s*\(\s*\)|locals\s*\(\s*\)|vars\s*\([^)]{0,200}\))\s*\[/, name: "funkcja wybierana nazwą wyliczaną" },
  { pattern: /(?<![.\w])vars\s*\([^)]{0,200}\)\s*\.(?:items|values|get)\b|\.__dict__\s*(?:\[|\.(?:items|values|get)\b)|\binspect\.getmembers\b|\bObject\.(?:values|entries|keys|getOwnPropertyNames)\s*\(\s*(?:require|globalThis|global|process|module)\b/, name: "funkcja wybierana nazwą wyliczaną" },
  { pattern: /\]\s*\(|\bReflect\.(?:get|apply)\b|\bctypes\b|\bffi\b|\bFiddle\b|\bsyscall\b|\bdlopen\b/i, name: "funkcja wybierana nazwą wyliczaną" },
  { pattern: /\b(?:sleep|usleep|system|popen|run|call|Popen|check_output|check_call|select|wait\w*|exec\w*|spawn\w*|setTimeout|setInterval|time|subprocess|threading|asyncio|os)\s+as\s+\w+|\b(?:execSync|execFileSync|spawnSync|execFile|exec|spawn|setTimeout|setInterval)\s*:\s*[A-Za-z_$]/, name: "funkcja pod nazwą zastępczą" },
];

const LAUNCHER = "(?:os\\.(?:system|popen|exec[lv]p?e?|spawn[lv]p?e?|posix_spawnp?)|subprocess\\.\\w+|commands\\.getoutput|shell_exec|passthru|proc_open|pcntl_exec|execSync|execFileSync|spawnSync|execFile|Bun\\.spawn(?:Sync)?|Bun\\.\\$|Deno\\.Command|IO\\.popen|Open3\\.\\w+|Process\\.spawn|io\\.popen|os\\.execute|(?<![.\\w])(?:system|popen|exec|spawn|check_output|check_call|getoutput|Popen|syscmd|esyscmd))";
const STRING = "(?:\"(?:[^\"\\\\]|\\\\[^])*\"|'(?:[^'\\\\]|\\\\[^])*')";
const LAUNCH_ANY = new RegExp(LAUNCHER + "\\s*(?:\\(|(?=\\s*[\"'\\[$@]))", "g");
const LAUNCH_TEXT = new RegExp("^\\s*(?:new\\s+)?\\(?\\s*(" + STRING + ")\\s*(?:,\\s*\\[((?:\\s*" + STRING + "\\s*,?)*)\\])?");
const LAUNCH_LIST = new RegExp("^\\s*\\(?\\s*\\[((?:\\s*" + STRING + "\\s*,?)+)\\]");
const BACKTICK = /`([^`$\n]{0,2000})`|\b(?:qx|%x)\s*[({[/!|]([^)}\]/!|\n]{0,2000})[)}\]/!|]/g;
const STRING_ALL = new RegExp(STRING, "g");

function unquote(literal: string): string {
  return literal.slice(1, -1).replace(/\\([^])/g, "$1");
}

function listWords(list: string): string[] {
  return (list.match(STRING_ALL) ?? []).map(unquote);
}

/** Polecenie uruchamiane w miejscu wywołania; `null`, gdy argument nie jest napisem ani listą napisów. */
function launchedAt(rest: string): string | null {
  const text = LAUNCH_TEXT.exec(rest);
  if (text !== null) return [unquote(text[1] ?? "''"), ...listWords(text[2] ?? "")].join(" ");
  const list = LAUNCH_LIST.exec(rest);
  return list === null ? null : listWords(list[1] ?? "").join(" ");
}

/** Polecenia uruchamiane z kodu wbudowanego (`system`, `subprocess`, `execSync`, odwrócone apostrofy). */
function codeLaunches(code: string, backticks: boolean): CodeLaunches {
  const text = joinLiterals(code);
  const commands: string[] = [];
  let dynamic = false;
  for (const match of text.matchAll(LAUNCH_ANY)) {
    const command = launchedAt(text.slice(match.index + match[0].length));
    if (command === null) dynamic = true;
    else commands.push(command);
  }
  if (backticks) for (const match of text.matchAll(BACKTICK)) commands.push(match[1] ?? match[2] ?? "");
  if (/\bsubprocess\b|\bchild_process\b|\bOpen3\b/.test(text) && commands.length === 0) dynamic = true;
  return { commands, dynamic };
}

/** Ustalenia zależne od dwóch cech kodu naraz: zegar pod własną nazwą, wielka liczba w zmiennej, sieć bez limitu. */
function combinedFinding(folded: string): string | null {
  if (BUSY_CLOCK.test(folded) || (CLOCK_ALIAS.test(folded) && LOOP_WORD.test(folded))) return "pętla zajęta z warunkiem czasu w kodzie wbudowanym";
  if (HUGE_ASSIGNED.test(folded) && ITERATION.test(folded)) return "pętla o bardzo dużej liczbie obrotów w kodzie wbudowanym";
  if (NETWORK.test(folded) && !NETWORK_LIMIT.test(folded)) return "połączenie sieciowe bez limitu czasu w kodzie wbudowanym";
  return null;
}

/** Wstrzymanie, pętla zajęta albo treść wyliczana w kodzie wbudowanym; ocena na kodzie po połączeniu napisów. */
function inspectCode(code: string): CodeFinding | null {
  const joined = joinLiterals(code);
  const folded = joined.replace(/["'`]/g, "");
  const waiting = WAITING_WORDS.find((rule) => rule.pattern.test(folded))?.name ?? combinedFinding(folded);
  if (waiting !== null) return { kind: "waiting", name: waiting };
  const dynamic = DYNAMIC_CODE.find((rule) => rule.pattern.test(joined));
  return dynamic === undefined ? null : { kind: "unresolved", name: dynamic.name };
}

export { inspectCode, codeLaunches, foldCode, joinLiterals };
export type { CodeFinding, CodeLaunches };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
