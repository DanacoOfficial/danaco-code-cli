// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: delete-guard (sektor guardów hooków Danaco Code).
// Odpowiedzialność: moduł stanowi guard kasowania plików. Rozpoznaje polecenia usuwające dane
//   z pominięciem kosza, w tym `rm`, `rmdir`, `unlink`, `shred` oraz kasowanie realizowane przez
//   `find` i `xargs`, z uwzględnieniem podniesienia uprawnień, powłok osadzonych oraz katalogów
//   systemowych, i odmawia takich operacji.
// Zależności: moduły formatowania zgodnego z Pythonem oraz wspólna warstwa guardów udostępniająca
//   analizę poleceń powłoki.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { pythonStrip, pythonStripChars } from "../python-format.ts";
import { lastPart, properCommand, pyFullMatch, pyMatch, pyRe, segments, withoutHeredoc } from "./secrets-guard.ts";
import { defineGroup, readGroup } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import { hostPath } from "./host-slots.ts";
import type { GuardContext } from "./secrets-guard.ts";

/** Polecenia kasujące od razu (bez kosza), gdy pochodzą z systemu albo działają jako root. */
const DELETING: ReadonlySet<string> = new Set(["rm", "rmdir"]);
/** Polecenia, które kasują od razu zawsze: kosza nie obsługują. */
const ALWAYS_WITHOUT_TRASH: ReadonlySet<string> = new Set(["unlink", "shred"]);
const SYSTEM_DIRECTORIES: ReadonlySet<string> = new Set([
  "/usr/bin", "/bin", "/usr/sbin", "/sbin", "/usr/local/bin", "/usr/local/sbin",
]);
/** Opakowania kosza wywołane pełną ścieżką: także pod sudo przenoszą do kosza. */
const TRASH_WRAPPER_PATHS: readonly (readonly ["nexus" | "server", string])[] = [
  ["server", "danaco-services/trash-fs/app/bin/rm"],
  ["nexus", "danaco-programs/bin/rm"],
];

/** Zmienna DANACO_TRASH_RM_PATHS: lista pełnych ścieżek opakowań kosza uznawanych za bezpieczne. */
const TRASH_PATHS = defineGroup("TRASH", {
  RM_PATHS: { kind: "list", fallback: [] },
});

/**
 * Zwraca ścieżki opakowań kosza: jawną listę z `DANACO_TRASH_RM_PATHS` oraz ścieżki wynikające ze
 * slotów `DANACO_HOST_*_ROOT`; poza profilem `server` bez ustawionych slotów i listy zbiór jest pusty.
 */
function trashWrappers(env: EnvSource = process.env): ReadonlySet<string> {
  const slots = TRASH_WRAPPER_PATHS.map(([which, relative]) => hostPath(which, relative, env));
  const listed = readGroup(TRASH_PATHS, env).RM_PATHS;
  return new Set([...slots, ...listed].filter((path) => path !== ""));
}
/** Przedrostki podnoszące uprawnienia. */
const ELEVATING: ReadonlySet<string> = new Set(["sudo", "doas", "pkexec"]);
/** Powłoki przyjmujące kod po `-c`. */
const SHELLS: ReadonlySet<string> = new Set(["bash", "sh", "dash", "zsh", "ksh", "fish"]);
const USER_CHANGING_COMMANDS: ReadonlySet<string> = new Set(["su", "runuser"]);
/** Opcje xargs, po których stoi wartość. */
const XARGS_OPTIONS_WITH_VALUE: ReadonlySet<string> = new Set([
  "-I", "-i", "-n", "-P", "-L", "-d", "-E", "-s", "-a", "--max-args", "--max-procs", "--delimiter",
]);
/** Największa głębokość zagnieżdżenia kodu osadzonego. */
const MAX_DEPTH = 4;
/** Skupione opcje powłoki zawierające `c` (`-lc`, `-ic`). */
const SHELL_COMMAND_OPTION = pyRe(String.raw`-[a-z]*c[a-z]*`);
/** Przypisanie własnej ścieżki wyszukiwania programów. */
const PATH_ASSIGNMENT = pyRe(String.raw`^PATH=`);
/** Wstępny test obecności polecenia kasującego. */
const DELETE_PRESENT = pyRe(String.raw`(^|[\s;&|(/'"` + "`" + String.raw`])(rm|rmdir|unlink|shred|find|xargs)(\s|$)`);
/** Zakończenia polecenia `find -exec`. */
const EXEC_ENDS = [";", "\\;", "+"];

/** Kontekst guardu kasowania: komunikaty. */
type DeleteContext = Pick<GuardContext, "messages"> & { env?: EnvSource };

function withoutQuotes(word: string): string {
  return pythonStripChars(pythonStrip(word), "'\"");
}

function deletesSystemWide(words: string[], asRoot: boolean, context: DeleteContext): string | null {
  if (words.length === 0) return null;
  const path = words[0] ?? "";
  const name = lastPart(path);
  const msg = (key: string, values: Record<string, string> = {}): string => context.messages.text(key, values);
  if (name === "busybox" && words.length > 1) return deletesSystemWide(words.slice(1), true, context);
  if (ALWAYS_WITHOUT_TRASH.has(name)) return msg("guard.delete.immediate", { program: name });
  if (DELETING.has(name)) {
    if (trashWrappers(context.env).has(path)) return null;
    const directory = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    if (SYSTEM_DIRECTORIES.has(directory)) return msg("guard.delete.system_path", { path, program: name });
    if (asRoot) return msg("guard.delete.as_root", { program: name });
  }
  if (name === "find") return findDeletes(words.slice(1), asRoot, context);
  if (name === "xargs") return xargsDeletes(words.slice(1), asRoot, context);
  return null;
}

/** Ocenia `find`: `-delete` albo kasujące polecenie po `-exec`, `-execdir`, `-ok`, `-okdir`. */
function findDeletes(args: string[], asRoot: boolean, context: DeleteContext): string | null {
  if (args.includes("-delete")) return context.messages.text("guard.delete.find_delete");
  let index = 0;
  while (index < args.length) {
    if (["-exec", "-execdir", "-ok", "-okdir"].includes(args[index] ?? "")) {
      const command: string[] = [];
      index++;
      while (index < args.length && !EXEC_ENDS.includes(args[index] ?? "")) {
        command.push(args[index] ?? "");
        index++;
      }
      const result = deletesSystemWide(command, asRoot, context);
      if (result) return context.messages.text("guard.delete.find_exec", { reason: result });
    }
    index++;
  }
  return null;
}

/** Ocenia polecenie uruchamiane przez `xargs` po pominięciu jego opcji. */
function xargsDeletes(args: string[], asRoot: boolean, context: DeleteContext): string | null {
  let index = 0;
  while (index < args.length && (args[index] ?? "").startsWith("-"))
    index += XARGS_OPTIONS_WITH_VALUE.has(args[index] ?? "") ? 2 : 1;
  const result = deletesSystemWide(args.slice(index), asRoot, context);
  return result ? context.messages.text("guard.delete.xargs", { reason: result }) : null;
}

function embedded(words: string[]): string | null {
  const name = words.length > 0 ? lastPart(words[0] ?? "") : "";
  if (SHELLS.has(name) || USER_CHANGING_COMMANDS.has(name)) {
    for (let index = 0; index < words.length; index++) {
      const word = words[index] ?? "";
      if ((word === "-c" || pyFullMatch(SHELL_COMMAND_OPTION, word)) && index + 1 < words.length)
        return withoutQuotes(words[index + 1] ?? "");
    }
  }
  if (name === "eval" && words.length > 1) return withoutQuotes(words.slice(1).join(" "));
  return null;
}

function evaluateText(command: string, asRoot: boolean, depth: number, context: DeleteContext): string | null {
  for (const words of segments(withoutHeredoc(command))) {
    const proper = properCommand(words);
    if (proper.length === 0) continue;
    const prefix = words.slice(0, words.length - proper.length);
    const root = asRoot || prefix.some((word) => ELEVATING.has(lastPart(word)));
    if (prefix.some((word) => pyMatch(PATH_ASSIGNMENT, word)) && DELETING.has(lastPart(proper[0] ?? "")))
      return context.messages.text("guard.delete.own_path");
    let result = deletesSystemWide(proper, root, context);
    if (result) return result;
    const name = lastPart(proper[0] ?? "");
    if (depth >= MAX_DEPTH) continue;
    const inner = embedded(proper);
    if (inner) {
      result = evaluateText(inner, root || USER_CHANGING_COMMANDS.has(name), depth + 1, context);
      if (result) return result;
    }
    if (name === "ssh" && proper.length > 2) {
      for (const remote of [proper[proper.length - 1] ?? "", proper.slice(2).join(" ")]) {
        result = evaluateText(withoutQuotes(remote), false, depth + 1, context);
        if (result) return result;
      }
    }
  }
  return null;
}

/**
 * Zwraca powód odrzucenia (z podpowiedzią) albo `null`, gdy polecenie nie kasuje z pominięciem
 * kosza.
 */
function evaluate(command: string, context: DeleteContext): string | null {
  if (!DELETE_PRESENT.test(command || "")) return null;
  const reason = evaluateText(command, false, 0, context);
  if (reason === null) return null;
  const wrapper = wrapperDescription(context);
  return context.messages.text("guard.delete.prefix", { reason, wrapper, hint: context.messages.text("guard.delete.hint", { wrapper }) });
}

/**
 * Opis opakowania kosza do komunikatu: pierwsza znana ścieżka wywołana przez `sudo` albo informacja,
 * że w bieżącym profilu opakowanie nie jest skonfigurowane.
 */
function wrapperDescription(context: DeleteContext): string {
  const env = context.env ?? process.env;
  const preferred = hostPath("nexus", "danaco-programs/bin/rm", env);
  const first = preferred !== "" ? preferred : [...trashWrappers(env)][0];
  return first === undefined ? "— (DANACO_TRASH_RM_PATHS)" : `\`sudo ${first}\``;
}

/** Wiąże ocenę polecenia z komunikatami. */
function bindDeleteGuard(context: DeleteContext): { evaluate(command: string): string | null } {
  return { evaluate: (command) => evaluate(command, context) };
}

export {
  DELETING,
  ALWAYS_WITHOUT_TRASH,
  SYSTEM_DIRECTORIES,
  trashWrappers,
  ELEVATING,
  SHELLS,
  USER_CHANGING_COMMANDS,
  deletesSystemWide,
  embedded,
  evaluateText,
  evaluate,
  bindDeleteGuard,
};
export type { DeleteContext };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
