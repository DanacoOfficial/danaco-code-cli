// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/cloud/args.ts
// Responsibility:   moduł odczytuje argumenty wiersza poleceń dotyczące Danaco Environments: flagi `--cloud [opis|identyfikator]`, `--environment <identyfikator>` i `--teleport [sesja]` oraz opcje podpolecenia `runner`. Moduł usuwa flagi chmurowe z listy argumentów, aby pozostałe parsery Code CLI nie traktowały ich wartości jako treści wiadomości.
// Dependencies:     brak zależności zewnętrznych.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/** Interfejs opisuje flagi Danaco Environments odczytane z wiersza poleceń. */
interface CloudArgs {
  /** Wartość `true` oznacza flagę `--cloud` bez wartości; tekst zawiera opis nowej sesji albo identyfikator istniejącej. */
  readonly cloud: string | true | undefined;
  readonly environment: string | undefined;
  readonly teleport: string | true | undefined;
}

/** Interfejs opisuje wynik odczytu: argumenty bez flag chmurowych i same flagi chmurowe. */
interface ExtractedCloudArgs {
  readonly argv: string[];
  readonly cloud: CloudArgs;
}

/** Interfejs opisuje opcje podpolecenia `runner`. */
interface RunnerArgs {
  readonly environment: string | undefined;
  readonly name: string | undefined;
  readonly maxSessions: number | undefined;
  readonly workDir: string | undefined;
  /** Port lokalnego serwera stanu (127.0.0.1); 0 wybiera wolny port. */
  readonly healthPort: number | undefined;
}

/** Funkcja zwraca wartość flagi z osobnego argumentu albo z postaci `flaga=wartość`; zwraca też indeks ostatniego zużytego argumentu. */
function valueOf(argv: readonly string[], index: number, inline: string | undefined): { value: string | undefined; last: number } {
  if (inline !== undefined) return { value: inline, last: index };
  const next = argv[index + 1];
  if (next !== undefined && !next.startsWith("-")) return { value: next, last: index + 1 };
  return { value: undefined, last: index };
}

/** Funkcja rozdziela argument na nazwę flagi i wartość podaną po znaku równości. */
function splitFlag(arg: string): { name: string; inline: string | undefined } {
  const equals = arg.startsWith("--") ? arg.indexOf("=") : -1;
  return equals === -1 ? { name: arg, inline: undefined } : { name: arg.slice(0, equals), inline: arg.slice(equals + 1) };
}

/** Funkcja wyodrębnia flagi chmurowe z argumentów i zwraca pozostałe argumenty razem z odczytanymi flagami. */
function extractCloudArgs(argv: readonly string[]): ExtractedCloudArgs {
  const rest: string[] = [];
  let cloud: string | true | undefined;
  let environment: string | undefined;
  let teleport: string | true | undefined;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index] ?? "";
    const { name, inline } = splitFlag(arg);
    if (name === "--cloud") {
      const read = valueOf(argv, index, inline);
      cloud = read.value ?? true;
      index = read.last;
    } else if (name === "--environment") {
      const read = valueOf(argv, index, inline);
      environment = read.value;
      index = read.last;
    } else if (name === "--teleport") {
      const read = valueOf(argv, index, inline);
      teleport = read.value ?? true;
      index = read.last;
    } else rest.push(arg);
  }
  return { argv: rest, cloud: { cloud, environment, teleport } };
}

/** Funkcja odczytuje opcje podpolecenia `runner` z argumentów następujących po nazwie podpolecenia. */
function parseRunnerArgs(argv: readonly string[]): RunnerArgs {
  let environment: string | undefined;
  let name: string | undefined;
  let maxSessions: number | undefined;
  let workDir: string | undefined;
  let healthPort: number | undefined;
  for (let index = 0; index < argv.length; index++) {
    const { name: flag, inline } = splitFlag(argv[index] ?? "");
    const read = valueOf(argv, index, inline);
    if (flag === "--environment") environment = read.value;
    else if (flag === "--name") name = read.value;
    else if (flag === "--max-sessions") maxSessions = read.value === undefined ? undefined : Number(read.value);
    else if (flag === "--work-dir") workDir = read.value;
    else if (flag === "--health-port") healthPort = read.value === undefined ? undefined : Number(read.value);
    else continue;
    index = read.last;
  }
  return { environment, name, maxSessions: maxSessions !== undefined && Number.isInteger(maxSessions) && maxSessions > 0 ? maxSessions : undefined, workDir, healthPort: healthPort !== undefined && Number.isInteger(healthPort) && healthPort >= 0 && healthPort <= 65535 ? healthPort : undefined };
}

export { extractCloudArgs, parseRunnerArgs, splitFlag, valueOf };
export type { CloudArgs, ExtractedCloudArgs, RunnerArgs };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
