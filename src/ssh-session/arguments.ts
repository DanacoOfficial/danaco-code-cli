// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: ssh-session/arguments (sektor pracy przez SSH Danaco Code CLI).
// Odpowiedzialność: moduł wydziela z wiersza poleceń flagi wyboru hosta (`--ssh` i `--ssh-dir`), rozstrzyga rodzaj
//   pracy przez SSH (wydruk jednorazowy, usługa dla aplikacji albo terminal interaktywny) i buduje argumenty, z którymi
//   Code CLI startuje na hoście. Pozostałe flagi użytkownika trafiają na host bez zmian.
// Zależności: moduł service/cli-args.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { parseCliArguments, usesServiceFlags } from "../service/cli-args.ts";

/** Typ opisuje rodzaj pracy przez SSH, który jest wydrukiem jednorazowym, usługą sterowaną przez aplikację albo terminalem interaktywnym. */
type SshRunKind = "print" | "service" | "terminal";

/** Interfejs opisuje flagi wyboru hosta wydzielone z wiersza poleceń. */
interface SshFlags {
  readonly present: boolean;
  readonly host: string | undefined;
  readonly directory: string | undefined;
  readonly rest: string[];
}

/** Flagi, które po stronie Code CLI na hoście nie mają sensu, bo dotyczą tego urządzenia albo gniazda lokalnego. */
const LOCAL_ONLY_VALUE_FLAGS: ReadonlySet<string> = new Set(["--socket"]);

/**
 * Wydziela z wiersza poleceń flagi `--ssh [host]` i `--ssh-dir <katalog>`.
 *
 * Flaga `--ssh` bez wartości, z wartością zaczynającą się od myślnika albo z pustą wartością po znaku równości oznacza
 * wybór hosta z listy. Wartość flagi może stać w osobnym argumencie albo po znaku równości.
 *
 * @param argv Argumenty wiersza poleceń.
 * @returns Wybrany host, katalog roboczy na hoście i pozostałe argumenty bez flag wyboru hosta.
 */
function extractSshFlags(argv: readonly string[]): SshFlags {
  const rest: string[] = [];
  let present = false;
  let host: string | undefined;
  let directory: string | undefined;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index] ?? "";
    if (arg === "--ssh") {
      present = true;
      const next = argv[index + 1];
      if (next !== undefined && !next.startsWith("-")) {
        host = next;
        index++;
      }
    } else if (arg.startsWith("--ssh=")) {
      present = true;
      const value = arg.slice("--ssh=".length);
      if (value !== "") host = value;
    } else if (arg === "--ssh-dir") {
      const next = argv[index + 1];
      if (next !== undefined) directory = next;
      index++;
    } else if (arg.startsWith("--ssh-dir=")) directory = arg.slice("--ssh-dir=".length);
    else rest.push(arg);
  }
  return { present, host, directory, rest };
}

/**
 * Rozstrzyga rodzaj pracy przez SSH na podstawie argumentów i tego, czy standardowe wejście jest terminalem.
 *
 * @param argv Argumenty bez flag wyboru hosta.
 * @param interactive Wartość prawda, gdy standardowe wejście jest terminalem.
 * @returns Rodzaj pracy.
 */
function sshRunKind(argv: readonly string[], interactive: boolean): SshRunKind {
  const options = parseCliArguments(argv);
  if (options.inputFormat !== undefined && options.outputFormat !== undefined && usesServiceFlags(options)) return "service";
  if (options.print || options.prompt !== undefined || !interactive) return "print";
  return "terminal";
}

/**
 * Usuwa z argumentów flagi dotyczące wyłącznie tego urządzenia.
 *
 * @param argv Argumenty wiersza poleceń.
 * @returns Argumenty bez flag `--socket` i `--attach-serve`.
 */
function withoutLocalFlags(argv: readonly string[]): string[] {
  const kept: string[] = [];
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index] ?? "";
    const name = arg.includes("=") && arg.startsWith("--") ? arg.slice(0, arg.indexOf("=")) : arg;
    if (LOCAL_ONLY_VALUE_FLAGS.has(name)) {
      if (!arg.includes("=")) index++;
    } else if (arg !== "--attach-serve") kept.push(arg);
  }
  return kept;
}

/**
 * Buduje argumenty, z którymi Code CLI startuje na hoście.
 *
 * Dla terminala dodaje flagi protokołu usługi z wiadomościami częściowymi, aby terminal mógł wyświetlać odpowiedź na
 * bieżąco. Dla usługi i wydruku przekazuje flagi użytkownika bez zmian.
 *
 * @param argv Argumenty bez flag wyboru hosta.
 * @param kind Rodzaj pracy.
 * @returns Argumenty dla Code CLI na hoście.
 */
function buildRemoteArguments(argv: readonly string[], kind: SshRunKind): string[] {
  const base = withoutLocalFlags(argv);
  if (kind !== "terminal") return base;
  return [...base, "--input-format", "stream-json", "--output-format", "stream-json", "--include-partial-messages"];
}

export { extractSshFlags, sshRunKind, buildRemoteArguments, withoutLocalFlags };
export type { SshFlags, SshRunKind };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
