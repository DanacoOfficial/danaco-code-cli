// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Pytanie poboczne `/btw` jest rozstrzygane w osobnym rozwidleniu sesji, aby nie naruszyć głównej
// rozmowy, jak w relay launchera.

import type { ControlResult } from "./control.ts";

const MAX_TURNS = 40;
const DROPPED_FLAGS: Record<string, number> = {
  "--output-format": 1,
  "--input-format": 1,
  "--permission-prompt-tool": 1,
  "--session-id": 1,
  "--name": 1,
  "--thinking-display": 1,
  "--max-turns": 1,
  "--resume": 1,
  "-r": 1,
  "--verbose": 0,
  "--include-partial-messages": 0,
  "--replay-user-messages": 0,
  "--print": 0,
  "-p": 0,
  "--continue": 0,
  "-c": 0,
  "--fork-session": 0,
};

/**
 * Flagi strumienia i tożsamości sesji są pomijane w rozwidleniu; pytanie jest przekazywane na wejście.
 */
function sideQuestionArguments(
  args: readonly string[],
  session: string,
  maxTurns = MAX_TURNS,
): string[] {
  const kept: string[] = [];
  for (let index = 0; index < args.length; index++) {
    const argument = args[index] ?? "";
    const name = argument.split("=", 1)[0] ?? "";
    const drop = Object.hasOwn(DROPPED_FLAGS, name) ? DROPPED_FLAGS[name] : undefined;
    if (drop !== undefined) {
      index += argument.includes("=") ? 0 : drop;
      continue;
    }
    kept.push(argument);
  }
  return [
    ...kept,
    "--print",
    "--resume",
    session,
    "--fork-session",
    "--output-format",
    "json",
    `--max-turns=${maxTurns}`,
  ];
}

// Tekst odpowiedzi z wyniku rozwidlenia; brak wyniku daje pusty napis.
function sideQuestionAnswer(stdout: string): string {
  const lines = stdout.trim().split("\n");
  for (let index = lines.length - 1; index >= 0; index--) {
    try {
      const row = JSON.parse(lines[index] ?? "") as { type?: string; result?: unknown };
      if (row.type === "result") return typeof row.result === "string" ? row.result : "";
    } catch {
      continue;
    }
  }
  return "";
}

interface ForkOutcome {
  stdout: string;
  failure?: string;
}
type ForkRunner = (input: string, args: readonly string[]) => Promise<ForkOutcome>;

/**
 * Obsługuje żądanie `side_question`. Puste pytanie i brak wykonawcy rozwidlenia odrzuca, a
 * odpowiedź bez tekstu zgłasza jako błąd z opisem.
 */
async function handleSideQuestion(
  body: Record<string, unknown>,
  session: string,
  args: readonly string[],
  run: ForkRunner | undefined,
): Promise<ControlResult> {
  if (!run) {
    const error = "Unsupported control request subtype: side_question";
    return { ok: false, error, code: "unsupported_request" };
  }
  const question = typeof body.question === "string" ? body.question.trim() : "";
  if (!question) return { ok: false, error: "side_question: question must be a non-empty string" };
  const result = await run(question, sideQuestionArguments(args, session));
  const answer = sideQuestionAnswer(result.stdout);
  if (answer) return { ok: true, response: { response: answer, synthetic: false } };
  const failure = result.failure ?? "no result";
  return { ok: false, error: `The side question got no answer (${failure}).` };
}

export { MAX_TURNS, sideQuestionArguments, sideQuestionAnswer, handleSideQuestion };
export type { ForkRunner };
