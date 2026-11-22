// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: files/write/pycheck (program files, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł udostępnia uruchamianie kontroli składni dla narzędzi zapisu,
//   kierując kontrolę składni języka Python do trwałego procesu usługowego sesji zamiast
//   uruchamiać interpreter przy każdej zmianie. Brak odpowiedzi procesu albo jego
//   niedostępność powoduje przejście do zwykłego, jednorazowego uruchomienia kontroli.
// Zależności: typy procesu usługowego i kontekstu z sektora rdzenia narzędzi oraz funkcje
//   uruchamiania poleceń z programu bezpieczeństwa.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { ServiceProcess, ToolContext } from "../../core/index.ts";
import { contextRunner } from "../../safety/index.ts";
import type { CommandRunner, RunOutcome } from "../../safety/index.ts";

/** Odpowiedź procesu kontroli: `e` to opis błędu składni (`wiersz:kolumna: komunikat`) albo `null`; `f` oznacza błąd inny niż składniowy. */
interface Reply {
  i: number;
  e?: string | null;
  f?: number;
}

/** Trwały proces kontroli składni Pythona jednej sesji wraz z pytaniami bez odpowiedzi. */
interface Checker {
  process: ServiceProcess;
  pending: Map<number, (reply: Reply | null) => void>;
  next: number;
}

const PREFIX = "DANACO_TOOLS_FILES_WRITE_";
/** Nazwa trwałego procesu usługowego sesji realizującego kontrolę składni języka Python. */
const SERVICE_NAME = "files-python-check";
const IDLE_S = 300;
const REPLY_TIMEOUT_MS = 5000;
const LOOP = [
  "import sys, json",
  "for line in sys.stdin:",
  "    try:",
  "        r = json.loads(line)",
  "    except ValueError:",
  "        continue",
  "    o = {'i': r.get('i')}",
  "    try:",
  "        compile(r.get('s', ''), '<stdin>', 'exec', 1024)",
  "        o['e'] = None",
  "    except SyntaxError as e:",
  "        o['e'] = f'{e.lineno}:{e.offset}: {e.msg}'",
  "    except Exception:",
  "        o['f'] = 1",
  "    sys.stdout.write(json.dumps(o) + '\\n')",
  "    sys.stdout.flush()",
  "",
].join("\n");

const checkers = new Map<number, Checker>();
const runners = new WeakMap<ToolContext, CommandRunner>();

function enabled(context: ToolContext): boolean {
  return !["0", "false", "off"].includes((context.env[PREFIX + "PYTHON_SERVICE"] ?? "1").toLowerCase());
}

function idleMs(context: ToolContext): number {
  const seconds = Number(context.env[PREFIX + "PYTHON_IDLE_S"] ?? "");
  return (Number.isInteger(seconds) && seconds > 0 ? seconds : IDLE_S) * 1000;
}

function settle(checker: Checker, line: string): void {
  let reply: Reply;
  try {
    reply = JSON.parse(line) as Reply;
  } catch {
    return;
  }
  const done = checker.pending.get(reply.i);
  checker.pending.delete(reply.i);
  done?.(reply);
}

function attach(process: ServiceProcess): Checker {
  const checker: Checker = { process, pending: new Map(), next: 1 };
  checkers.set(process.pid, checker);
  process.subscribe({
    line: (stream, line) => {
      if (stream === "stdout") settle(checker, line);
    },
    exit: () => {
      checkers.delete(process.pid);
      for (const done of checker.pending.values()) done(null);
      checker.pending.clear();
    },
  });
  return checker;
}

/** Działający proces kontroli tej sesji; uruchamia go pierwsza kontrola. `null`, gdy proces usługowy jest niedostępny. */
function openChecker(context: ToolContext): Checker | null {
  if (!enabled(context) || context.processes === undefined) return null;
  try {
    const running = context.processes.get(SERVICE_NAME);
    if (running !== undefined) return checkers.get(running.pid) ?? null;
    return attach(context.processes.start({ name: SERVICE_NAME, argv: ["python3", "-I", "-S", "-u", "-c", LOOP], capture: "none", idleMs: idleMs(context) }));
  } catch {
    return null;
  }
}

function ask(context: ToolContext, checker: Checker, source: string): Promise<Reply | null> {
  return new Promise((resolve) => {
    const id = checker.next;
    checker.next += 1;
    const cancel = context.clock.setTimeout(() => {
      checker.pending.delete(id);
      resolve(null);
    }, REPLY_TIMEOUT_MS);
    checker.pending.set(id, (reply) => {
      cancel();
      resolve(reply);
    });
    if (checker.process.write(JSON.stringify({ i: id, s: source }) + "\n")) return;
    checker.pending.delete(id);
    cancel();
    resolve(null);
  });
}

function isPythonCheck(argv: readonly string[]): boolean {
  return argv[0] === "python3" && argv.includes("-c") && (argv[argv.length - 1] ?? "").includes("compile(sys.stdin.read()");
}

async function checkPython(context: ToolContext, argv: string[], source: string, plain: CommandRunner): Promise<RunOutcome> {
  const checker = openChecker(context);
  const reply = checker === null ? null : await ask(context, checker, source);
  if (reply === null || reply.f !== undefined) return plain(argv, source);
  if (reply.e === null || reply.e === undefined) return { exitCode: 0, stdout: "", stderr: "" };
  return { exitCode: 1, stdout: reply.e + "\n", stderr: "" };
}

/**
 * Uruchamianie programów sprawdzających składnię dla narzędzi zapisu. Kontrola Pythona idzie do trwałego procesu
 * usługowego sesji (bez startu interpretera przy każdej zmianie); brak odpowiedzi albo procesu daje zwykłe uruchomienie.
 */
function syntaxRunner(context: ToolContext): CommandRunner {
  const known = runners.get(context);
  if (known !== undefined) return known;
  const plain = contextRunner(context);
  const runner: CommandRunner = (argv, stdin) => (isPythonCheck(argv) ? checkPython(context, argv, stdin, plain) : plain(argv, stdin));
  runners.set(context, runner);
  return runner;
}

export { SERVICE_NAME, syntaxRunner };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
