// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wzorców jakości. Odpowiada za opcjonalne sprawdzanie wyniku pracy agentów:
// panel sędziów, weryfikację adwersaryjną i krytyka kompletności; używany na żądanie.

// --- Werdykt i port sędziego ---
interface Judgment {
  approved: boolean;
  reason: string;
}

interface JudgePort {
  judge(prompt: string): Promise<Judgment>;
}

// --- Wzorce jakości oparte na porcie sędziego ---
async function judgePanel(prompt: string, judges: JudgePort[], threshold: number): Promise<boolean> {
  const results = await Promise.all(judges.map((judge) => judge.judge(prompt)));
  const approvals = results.filter((result) => result.approved).length;
  return approvals >= threshold;
}

async function adversarialVerify(claim: string, refuters: JudgePort[], majority: number): Promise<boolean> {
  const results = await Promise.all(refuters.map((refuter) => refuter.judge("Refute this claim: " + claim)));
  const refuted = results.filter((result) => result.approved).length;
  return refuted < majority;
}

async function completenessCritic(output: string, critic: JudgePort): Promise<Judgment> {
  return critic.judge("List what is missing from this result: " + output);
}

export { judgePanel, adversarialVerify, completenessCritic };
export type { Judgment, JudgePort };
