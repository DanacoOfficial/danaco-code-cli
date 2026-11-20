// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: state (program Danaco Terminal w sektorze narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł przekształca pełny zrzut stanu powłoki bash w zwartą migawkę sesji,
//   usuwając zmienne wewnętrzne powłoki oraz zmienne środowiska odziedziczone bez zmian i wyznaczając
//   listę zmiennych usuniętych ze środowiska przez polecenia sesji.
// Zależności: typ EnvSource z modułu wspólnego narzędzi natywnych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { EnvSource } from "../core/index.ts";

/** Napis rozpoczynający wiersz, który zamyka część migawki zawierającą zmienne i poprzedza listę zmiennych usuniętych. */
const VARIABLES_END = "__danaco_unset=";

/** Człony nazw zmiennych, których rdzeń nie przekazuje procesowi potomnemu. */
const WITHHELD_FRAGMENTS = ["TOKEN", "SECRET", "PASSWORD", "PASSWD", "CREDENTIAL", "API_KEY", "APIKEY", "PRIVATE_KEY", "AUTH"];

/** Zmienne bash pomijane w migawce: wewnętrzne, tylko do odczytu albo zależne od procesu, w tym znacznik procesów zadania nadawany każdemu wywołaniu osobno. */
const SKIPPED_VARIABLE =
  /^(?:BASH.*|EUID|PPID|UID|[S]HELLOPTS|FUNCNAME|GROUPS|HISTCMD|LINENO|RANDOM|SRANDOM|SECONDS|EPOCHREALTIME|EPOCHSECONDS|PIPESTATUS|DIRSTACK|COMP_.*|_|__danaco.*|DANACO_TOOLS_CORE_CALL(?:_ID)?|PWD|OLDPWD|SHLVL|OPTIND|OPTERR|HOSTNAME|HOSTTYPE|MACHTYPE|OSTYPE|IFS|PS1|PS2|PS4|MAILCHECK|HISTFILE|HISTFILESIZE|HISTSIZE|COLUMNS|LINES)$/;

const PLAIN_VALUE = /^[A-Za-z0-9_@%+=:,.\/ -]*$/;
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const ENTRY = /^declare -[A-Za-z-]+ ([A-Za-z_][A-Za-z0-9_]*)/;

/** Nazwy zmiennych środowiska procesu i wiersze `declare -x` zmiennych o wartości bez zmian. */
interface Inherited {
  names: string[];
  lines: Set<string>;
}

const cache = new WeakMap<object, Inherited>();

function inheritedOf(env: EnvSource, extra: Record<string, string>): Inherited {
  let found = cache.get(env);
  if (found === undefined) {
    found = { names: [], lines: new Set<string>() };
    for (const [name, value] of Object.entries({ ...env, ...extra })) {
      const withheld = !(name in extra) && WITHHELD_FRAGMENTS.some((fragment) => name.toUpperCase().includes(fragment));
      if (value === undefined || withheld || !NAME.test(name)) continue;
      found.names.push(name);
      if (PLAIN_VALUE.test(value)) found.lines.add("declare -x " + name + '="' + value + '"');
    }
    cache.set(env, found);
  }
  return found;
}

type Quote = "none" | "double" | "ansi";

/**
 * Wyznacza stan cudzysłowów obowiązujący po przetworzeniu wiersza wyjścia polecenia `declare -p`,
 * aby wartości wielowierszowe nie zostały błędnie rozpoznane jako oddzielne wpisy migawki.
 *
 * @param line Pojedynczy wiersz wyjścia polecenia `declare -p`.
 * @param initial Stan cudzysłowów obowiązujący na początku wiersza.
 * @returns Stan cudzysłowów obowiązujący po ostatnim znaku wiersza.
 */
function quoteAfter(line: string, initial: Quote): Quote {
  let quote = initial;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quote === "none") {
      if (char === '"') quote = "double";
      else if (char === "$" && line[index + 1] === "'") {
        quote = "ansi";
        index += 1;
      }
    } else if (char === "\\") {
      index += 1;
    } else if ((quote === "double" && char === '"') || (quote === "ansi" && char === "'")) {
      quote = "none";
    }
  }
  return quote;
}

/**
 * Zamienia pełny zrzut `declare -p` na migawkę stanu: usuwa zmienne wewnętrzne bash i zmienne środowiska
 * odziedziczone bez zmian oraz wyznacza listę zmiennych usuniętych ze środowiska przez polecenia sesji.
 */
function compactState(text: string, env: EnvSource, extra: Record<string, string>): string {
  const inherited = inheritedOf(env, extra);
  const lines = text.split("\n");
  const kept: string[] = [];
  const present = new Set<string>();
  let quote: Quote = "none";
  let dropping = false;
  let index = 0;
  for (; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (quote === "none") {
      if (line.startsWith(VARIABLES_END)) break;
      const name = ENTRY.exec(line)?.[1];
      if (name !== undefined) present.add(name);
      dropping = name === undefined || SKIPPED_VARIABLE.test(name) || inherited.lines.has(line);
    }
    quote = quoteAfter(line, quote);
    if (!dropping) kept.push(line);
  }
  const earlier = (lines[index] ?? "").slice(VARIABLES_END.length).match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? [];
  const removed = [...new Set([...earlier, ...inherited.names])].filter((name) => !present.has(name));
  return [...kept, VARIABLES_END + "'" + removed.join(" ") + "'", ...lines.slice(index + 1)].join("\n");
}

export { compactState, quoteAfter, VARIABLES_END };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
