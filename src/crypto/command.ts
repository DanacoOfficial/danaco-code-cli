// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// ============================================================================
// Moduł: crypto/command
// Odpowiedzialność: Moduł definiuje kontrakt wykonawcy poleceń zewnętrznych oraz
//   jego domyślną implementację. Wprowadzenie wykonawcy jako zależności wstrzykiwanej
//   pozwala modułom weryfikacji pozostać niezależnymi od sposobu uruchamiania procesów
//   i umożliwia podstawienie implementacji kontrolowanej w testach.
// Zależności: wykonawca procesów środowiska uruchomieniowego (Bun.spawn) oraz
//   wbudowane klasy Response, TextEncoder i AbortSignal.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Official.
// ============================================================================

/**
 * Opis pojedynczego wywołania programu zewnętrznego przekazywany wykonawcy.
 */
interface CommandInput {
  argv: string[];
  stdin?: string;
  env?: Record<string, string>;
  cwd?: string;
  timeoutMs?: number;
}

/**
 * Wynik wywołania programu zewnętrznego zwracany przez wykonawcę.
 */
interface CommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/**
 * Kontrakt wykonawcy poleceń: funkcja przyjmująca opis wywołania i zwracająca
 * obietnicę jego wyniku. Implementacja może być wstrzyknięta w miejsce domyślnej.
 */
type CommandRunner = (input: CommandInput) => Promise<CommandResult>;

/** Domyślny limit czasu wykonania polecenia w milisekundach, stosowany gdy wywołanie go nie określa. */
const DEFAULT_TIMEOUT_MS = 20_000;

/**
 * Domyślny wykonawca poleceń: uruchamia program jako proces potomny, przekazuje mu
 * ewentualne wejście standardowe oraz konfigurację środowiska i katalogu roboczego,
 * a następnie zbiera jego strumienie wyjściowe i kod zakończenia.
 *
 * @param input Opis wywołania: lista argumentów, wejście standardowe, środowisko,
 *   katalog roboczy oraz limit czasu.
 * @returns Obietnica rozwiązywana wynikiem wywołania (kod zakończenia i strumienie).
 * @throws Błąd, gdy lista argumentów jest pusta i nie wskazuje programu do uruchomienia.
 * @throws Błąd przerwania, gdy wykonanie przekroczy ustalony limit czasu.
 */
async function spawnCommand(input: CommandInput): Promise<CommandResult> {
  const [program, ...rest] = input.argv;
  if (program === undefined) throw new Error("command runner received an empty argv");
  const child = Bun.spawn({
    cmd: [program, ...rest],
    stdout: "pipe",
    stderr: "pipe",
    stdin: input.stdin === undefined ? "ignore" : new TextEncoder().encode(input.stdin),
    signal: AbortSignal.timeout(input.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    ...(input.env !== undefined ? { env: input.env } : {}),
    ...(input.cwd !== undefined ? { cwd: input.cwd } : {}),
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { exitCode, stdout, stderr };
}

export { spawnCommand, DEFAULT_TIMEOUT_MS };
export type { CommandInput, CommandResult, CommandRunner };

// ----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; redystrybucja i użycie poza warunkami licencji
// Danaco Official są zabronione.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku: crypto/command.
// ----------------------------------------------------------------------------
