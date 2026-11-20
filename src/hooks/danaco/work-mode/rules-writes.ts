// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/rules-writes.
//
// Odpowiedzialność: moduł rozpoznaje zapis w poleceniach powłoki — edycję pliku w miejscu, polecenia
// zmieniające, przenoszące i usuwające pliki oraz cele zapisu, w tym przekierowania wyjścia.
//
// Zależności: moduły python-format i python-regex oraz moduł work-mode/rules-parse.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { pythonStripChars } from "../python-format.ts";
import { pythonRegex } from "../python-regex.ts";
import { commands, name, positionalArguments, redirects, REDIRECT_OR_INPUT } from "./rules-parse.ts";

/** Edytor w miejscu: nazwa, pliki i znacznik rekurencji. */
type InPlaceEdit = readonly [program: string, files: string[], recursive: boolean];

/** Polecenia przenoszące, kopiujące i usuwające treść. */
const EXCHANGE: ReadonlySet<string> = new Set(["rm", "mv", "cp", "tee", "truncate", "dd", "shred", "unlink", "install", "ln", "patch", "rsync"]);

/** Polecenia, których każdy argument pozycyjny jest celem. */
const EXCHANGE_ALL_TARGETS: ReadonlySet<string> = new Set(["rm", "shred", "unlink", "truncate"]);

const EVAL_FLAG = pythonRegex(String.raw`^-[a-zA-Z0-9]*[eE]$`);
const FLAG_CLUSTER = pythonRegex(String.raw`^-([A-Za-z0-9]*)`);

/** Czy argument jest klastrem krótkich opcji zawierającym podaną literę. */
function cluster(argument: string, letter: string): boolean {
  if (!argument.startsWith("-") || argument.startsWith("--")) return false;
  return ((FLAG_CLUSTER.exec(argument) as RegExpExecArray)[1] as string).includes(letter);
}

/** Edytor w miejscu (`sed -i`, `perl -pi`, `awk -i inplace`, …) albo null. */
function editInPlace(words: readonly string[]): InPlaceEdit | null {
  const program = name(words);
  const args = words.slice(1).filter((word) => !REDIRECT_OR_INPUT.test(word));
  const recursive = args.some((word) => ["-r", "-R", "--recursive"].includes(word));
  if (program === "sed" || program === "gsed") {
    if (!args.some((word) => word === "--in-place" || word.startsWith("--in-place=") || cluster(word, "i"))) return null;
    const scriptInOption = args.some((word) => ["-e", "-f", "--expression", "--file"].includes(word) || word.startsWith("--expression="));
    const positional = positionalArguments(args, new Set(["-e", "-f", "--expression", "--file", "-l", "--line-length"]));
    return [program, scriptInOption ? positional : positional.slice(1), recursive];
  }
  if (program.startsWith("perl") || program === "ruby") {
    if (!args.some((word) => cluster(word, "i"))) return null;
    const hasEval = args.some((word) => EVAL_FLAG.test(word));
    const positional: string[] = [];
    let index = 0;
    while (index < args.length) {
      const word = args[index] as string;
      if (EVAL_FLAG.test(word)) {
        index += 2;
        continue;
      }
      if (!word.startsWith("-")) positional.push(word);
      index++;
    }
    return [program, hasEval ? positional : positional.slice(1), recursive];
  }
  if ((program === "awk" || program === "gawk") && (args.includes("inplace") || args.includes("--include=inplace"))) {
    const positional = positionalArguments(args, new Set(["-i", "-v", "-f", "-F"])).filter((word) => word !== "inplace");
    return [program, positional.slice(1), recursive];
  }
  if (program === "sd") {
    const positional = positionalArguments(args);
    return positional.length > 2 ? [program, positional.slice(2), recursive] : null;
  }
  if (program === "rpl") return [program, positionalArguments(args).slice(2), recursive];
  if (["dos2unix", "unix2dos", "mac2unix"].includes(program)) return [program, positionalArguments(args), recursive];
  if (["rename", "prename", "perl-rename", "file-rename", "mmv"].includes(program)) return [program, positionalArguments(args).slice(1), recursive];
  if (program === "ed" || program === "ex" || (["vim", "vi", "nvim"].includes(program) && args.some((word) => ["-es", "-e", "-s", "-Es"].includes(word)))) {
    return [program, positionalArguments(args), recursive];
  }
  return null;
}

/** Czy polecenie zapisuje, przenosi, kasuje albo przekierowuje wyjście poza `/dev/`. */
function writes(words: readonly string[], segment: readonly string[]): boolean {
  const program = name(words);
  if (editInPlace(words) !== null || EXCHANGE.has(program)) return true;
  if (program === "find" && words.includes("-delete")) return true;
  return redirects(segment).some((target) => !target.startsWith("/dev/"));
}

/** Czy którekolwiek polecenie tekstu zapisuje. */
function textWrites(text: string): boolean {
  return commands(text).some(([rest, , segment]) => writes(rest, segment));
}

/** Ścieżki, do których jedno polecenie zapisuje albo które usuwa lub przenosi. */
function commandWriteTargets(words: readonly string[], segment: readonly string[]): string[] {
  const targets = redirects(segment);
  const edit = editInPlace(words);
  if (edit !== null) return [...targets, ...edit[1]];
  const program = name(words);
  const withTarget = new Set(["-t", "--target-directory", "-S", "--suffix"]);
  if (program === "tee" || program === "sponge") {
    targets.push(...positionalArguments(words.slice(1), new Set(["-p"])));
  } else if (program === "dd") {
    targets.push(...words.slice(1).filter((word) => word.startsWith("of=")).map((word) => word.slice(3)));
  } else if (EXCHANGE_ALL_TARGETS.has(program)) {
    targets.push(...positionalArguments(words.slice(1)));
  } else if (program === "mv") {
    targets.push(...positionalArguments(words.slice(1), withTarget));
  } else if (EXCHANGE.has(program)) {
    const positional = positionalArguments(words.slice(1), withTarget);
    targets.push(...(positional.length > 1 ? positional.slice(1) : positional));
  } else if (program === "find" && words.includes("-delete")) {
    for (const word of words.slice(1)) {
      if (["-", "(", "!"].some((start) => word.startsWith(start))) break;
      targets.push(word);
    }
  }
  return targets.filter((target) => target !== "" && !target.startsWith("&")).map((target) => pythonStripChars(target, "'\""));
}

/** Ścieżki, do których polecenie zapisuje albo które usuwa. */
function writeTargets(text: string): string[] {
  const targets: string[] = [];
  for (const [rest, , segment] of commands(text)) targets.push(...commandWriteTargets(rest, segment));
  return targets;
}

export { EXCHANGE, EXCHANGE_ALL_TARGETS, editInPlace, writes, textWrites, commandWriteTargets, writeTargets };
export type { InPlaceEdit };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
