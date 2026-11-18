// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wzorców jakości. Odpowiada za opcjonalne sprawdzanie wyniku pracy agentów: panel sędziów,
// weryfikację adwersaryjną i krytyka kompletności; używany na żądanie, nie domyślnie.

// --- Werdykt i port sędziego ---
/** Werdykt sędziego: czy zaakceptowano oraz uzasadnienie. */
interface Judgment {
  approved: boolean;
  reason: string;
}

/** Port sędziego: na podstawie promptu zwraca werdykt. */
interface JudgePort {
  judge(prompt: string): Promise<Judgment>;
}

// --- Wzorce jakości oparte na porcie sędziego ---
/** Panel sędziów: zwraca akceptację, gdy liczba zgód osiąga próg. */
async function judgePanel(
  prompt: string,
  judges: JudgePort[],
  threshold: number,
): Promise<boolean> {
  const results = await Promise.all(judges.map((judge) => judge.judge(prompt)));
  const approvals = results.filter((result) => result.approved).length;
  return approvals >= threshold;
}

/** Weryfikacja adwersaryjna: przechodzi, gdy liczba obaleń nie osiąga większości. */
async function adversarialVerify(
  claim: string,
  refuters: JudgePort[],
  majority: number,
): Promise<boolean> {
  const prompt = "Refute this claim: " + claim;
  const results = await Promise.all(refuters.map((refuter) => refuter.judge(prompt)));
  const refuted = results.filter((result) => result.approved).length;
  return refuted < majority;
}

/** Krytyk kompletności: prosi sędziego o wskazanie, czego brakuje w wyniku. */
async function completenessCritic(output: string, critic: JudgePort): Promise<Judgment> {
  return critic.judge("List what is missing from this result: " + output);
}

export { judgePanel, adversarialVerify, completenessCritic };
export type { Judgment, JudgePort };
