// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/api/tokens-command.ts
// Responsibility:   Polecenie `danaco-code tokens`: liczenie tokenów pliku punktem count_tokens dla wskazanego modelu oraz różnicy tokenów dwóch wersji pliku (ref git albo drugi plik).
// Dependencies:     pakiet i18n; porty liczenia, odczytu plików i git wstrzykiwane przez wywołującego.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { t } from "@danaco-code-cli/i18n/catalog.ts";

/** Zależności polecenia; testy podstawiają liczenie, pliki i git. */
interface TokensCommandDeps {
  /** Liczy tokeny wejściowe tekstu dla modelu (punkt `POST /v1/messages/count_tokens`). */
  count(model: string, text: string): Promise<number>;
  /** Odczytuje plik tekstowy; rzuca przy błędzie. */
  readFile(path: string): string;
  /** Odczytuje całe standardowe wejście. */
  readStdin(): Promise<string>;
  /** Zwraca treść pliku w rewizji git (`git show <ref>:<plik>`); rzuca przy błędzie. */
  gitShow(ref: string, file: string): string;
  out(line: string): void;
  err(line: string): void;
}

interface ParsedArgs {
  sub: string;
  model?: string;
  from?: string;
  against?: string;
  files: string[];
  invalid: boolean;
}

function parse(args: readonly string[]): ParsedArgs {
  const parsed: ParsedArgs = { sub: args[0] ?? "", files: [], invalid: false };
  for (let index = 1; index < args.length; index += 1) {
    const arg = args[index] as string;
    const next = (): string | undefined => {
      index += 1;
      const value = args[index];
      if (value === undefined) parsed.invalid = true;
      return value;
    };
    if (arg === "--model" || arg === "-m") {
      const value = next();
      if (value !== undefined) parsed.model = value;
    } else if (arg === "--from") {
      const value = next();
      if (value !== undefined) parsed.from = value;
    } else if (arg === "--against") {
      const value = next();
      if (value !== undefined) parsed.against = value;
    } else if (arg.startsWith("--") || (arg.startsWith("-") && arg !== "-")) parsed.invalid = true;
    else parsed.files.push(arg);
  }
  return parsed;
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Obsługuje `danaco-code tokens count --model <id> <plik | ->` i
 * `danaco-code tokens diff --model <id> <plik> [--from <ref> | --against <plik>]`.
 * Różnica to liczba tokenów wersji bieżącej minus wersji porównywanej; bez `--from` i `--against` porównanie idzie z `HEAD`.
 *
 * @returns Kod wyjścia: 0 powodzenie, 1 błąd odczytu albo liczenia, 2 błędne użycie.
 */
async function runTokensCommand(args: readonly string[], deps: TokensCommandDeps): Promise<number> {
  const parsed = parse(args);
  if (parsed.sub === "--help" || parsed.sub === "-h" || parsed.sub === "help") {
    deps.out(t("tokens.usage"));
    return 0;
  }
  const countMode = parsed.sub === "count";
  const diffMode = parsed.sub === "diff";
  if ((!countMode && !diffMode) || parsed.invalid || parsed.files.length !== 1) {
    deps.err(t("tokens.usage"));
    return 2;
  }
  if (parsed.model === undefined || parsed.model === "") {
    deps.err(t("tokens.no_model"));
    return 2;
  }
  if (countMode && (parsed.from !== undefined || parsed.against !== undefined)) {
    deps.err(t("tokens.usage"));
    return 2;
  }
  if (diffMode && parsed.from !== undefined && parsed.against !== undefined) {
    deps.err(t("tokens.usage"));
    return 2;
  }
  const file = parsed.files[0] as string;
  const model = parsed.model;
  try {
    if (countMode) {
      const source = file === "-" ? "stdin" : file;
      let text: string;
      try {
        text = file === "-" ? await deps.readStdin() : deps.readFile(file);
      } catch (error) {
        deps.err(t("tokens.read_failed", { source, reason: reason(error) }));
        return 1;
      }
      deps.out(t("tokens.count", { tokens: String(await deps.count(model, text)), model, source }));
      return 0;
    }
    if (file === "-") {
      deps.err(t("tokens.usage"));
      return 2;
    }
    let after: string;
    try {
      after = deps.readFile(file);
    } catch (error) {
      deps.err(t("tokens.read_failed", { source: file, reason: reason(error) }));
      return 1;
    }
    let before: string;
    if (parsed.against !== undefined) {
      try {
        before = deps.readFile(parsed.against);
      } catch (error) {
        deps.err(t("tokens.read_failed", { source: parsed.against, reason: reason(error) }));
        return 1;
      }
    } else {
      const ref = parsed.from ?? "HEAD";
      try {
        before = deps.gitShow(ref, file);
      } catch (error) {
        deps.err(t("tokens.git_failed", { ref, file, reason: reason(error) }));
        return 1;
      }
    }
    const afterTokens = await deps.count(model, after);
    const beforeTokens = await deps.count(model, before);
    const delta = afterTokens - beforeTokens;
    deps.out(
      t("tokens.diff", {
        source: file,
        before: String(beforeTokens),
        after: String(afterTokens),
        delta: (delta > 0 ? "+" : "") + String(delta),
        model,
      }),
    );
    return 0;
  } catch (error) {
    deps.err(t("tokens.failed", { reason: reason(error) }));
    return 1;
  }
}

export { runTokensCommand };
export type { TokensCommandDeps };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
