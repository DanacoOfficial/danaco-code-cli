// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/engine/interaction.ts
// Responsibility:   moduł dostarcza porty obsługi narzędzi AskUserQuestion, EnterPlanMode i ExitPlanMode, obejmujące pytania zadawane w terminalu, pytania kierowane do klienta usługi oraz przełączanie trybu planu w stanie uprawnień sesji.
// Dependencies:     moduł korzysta z typów narzędzi interakcji i planu oraz z typu PermissionRuntime.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { AskAnswer, AskHandler, AskQuestion, AskReply } from "../tools/interaction/index.ts";
import type { AllowedPrompt, PlanController, PlanTransition } from "../tools/plan/index.ts";
import type { PermissionRuntime } from "../permissions/context.ts";

/** To funkcja zadająca pytanie w terminalu i zwracająca odpowiedź Operatora. */
type Prompt = (question: string) => Promise<string>;

/** To odpowiedzi według treści pytania albo odmowa (`undefined`). */
type ClientAnswers = (questions: readonly AskQuestion[]) => Promise<Record<string, string> | undefined>;

/** Składa treść pytania wraz z ponumerowanymi wariantami oraz instrukcją udzielenia odpowiedzi. */
function questionText(question: AskQuestion): string {
  const options = question.options.map((option, index) => "  " + String(index + 1) + ". " + option.label + (option.description === undefined ? "" : " — " + option.description));
  const how = question.multiSelect ? "Numery rozdzielone przecinkami albo własna odpowiedź" : "Numer albo własna odpowiedź";
  return [question.header + ": " + question.question, ...options, how + ":", "> "].join("\n");
}

/**
 * Zamienia odpowiedź Operatora na listę wybranych etykiet: numery odwołują się do wariantów pytania,
 * a dowolny inny tekst jest traktowany jako odpowiedź własna.
 */
function selectedOf(question: AskQuestion, reply: string): string[] {
  const parts = reply.split(",").map((part) => part.trim()).filter((part) => part !== "");
  const labels = parts.map((part) => (/^\d+$/.test(part) ? question.options[Number(part) - 1]?.label : undefined));
  if (parts.length > 0 && labels.every((label) => label !== undefined)) return question.multiSelect ? (labels as string[]) : [labels[0] as string];
  return reply.trim() === "" ? [] : [reply.trim()];
}

/** Tworzy obsługę pytań zadawanych kolejno w terminalu, zwracającą wybrane etykiety każdego pytania. */
function terminalAsk(prompt: Prompt): AskHandler {
  return async (questions) => {
    const answers: AskAnswer[] = [];
    for (const question of questions) answers.push({ header: question.header, selected: selectedOf(question, await prompt(questionText(question))) });
    return { answers };
  };
}

/** To odpowiedzi w postaci pierwowzoru: etykiety rozdzielone przecinkiem. */
function clientAsk(answer: ClientAnswers): AskHandler {
  return async (questions): Promise<AskReply> => {
    const answered = await answer(questions);
    if (answered === undefined) return { answers: [], response: "The user declined to answer the questions." };
    return {
      answers: questions.map((question) => ({
        header: question.header,
        selected: (answered[question.question] ?? "").split(",").map((label) => label.trim()).filter((label) => label !== ""),
      })),
    };
  };
}

/** Składa treść pytania o zatwierdzenie wyjścia z trybu planu wraz z listą dozwolonych poleceń. */
function approvalText(allowed: readonly AllowedPrompt[]): string {
  const listed = allowed.length === 0 ? "" : "\nPolecenia, które plan chce wykonywać bez ponownego pytania:\n" + allowed.map((entry) => "  - " + entry.prompt).join("\n");
  return "Wyjść z trybu planu i wykonać plan?" + listed + "\n[t/N] ";
}

/**
 * Tryb planu w stanie uprawnień sesji. Wyjście wymaga zgody Operatora (`approve`), jak zatwierdzenie
 * planu w pierwowzorze; polecenia `allowedPrompts` Operator widzi w pytaniu i nie stają się regułami.
 */
function planController(runtime: Pick<PermissionRuntime, "setMode" | "leavePlan">, approve: (text: string, allowed: readonly AllowedPrompt[]) => Promise<boolean>, recorded: (mode: string) => void): PlanController {
  return {
    async enterPlanMode(): Promise<PlanTransition> {
      const changed = runtime.setMode("plan");
      if (!changed.ok) return { ok: false, message: changed.error.message };
      recorded(changed.value);
      return { ok: true, mode: changed.value, message: "Entered plan mode: only reading is allowed outside the plan until the operator approves it." };
    },
    async exitPlanMode(allowed): Promise<PlanTransition> {
      if (!(await approve(approvalText(allowed), allowed))) return { ok: false, message: "The operator kept plan mode; revise the plan." };
      const mode = runtime.leavePlan();
      recorded(mode);
      return { ok: true, mode, message: "The operator approved the plan; permission mode is " + mode + "." };
    },
  };
}

export { clientAsk, planController, selectedOf, terminalAsk };
export type { ClientAnswers, Prompt };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
