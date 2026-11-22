// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: opcjonalna kontrola jakości wyniku pracy agentów workflow Code CLI.
// Odpowiedzialność: moduł udostępnia mechanizmy oceny wyniku przez zespół sędziów głosujących nad
// jego akceptacją, weryfikację przeciwstawną odrzucającą wynik obalony większością oraz krytyka
// kompletności wskazującego brakujące elementy wyniku.
// Zależności: moduł nie korzysta z innych modułów produktu.

/** Werdykt sędziego: znacznik akceptacji oraz uzasadnienie w postaci tekstu. */
interface Judgment {
  approved: boolean;
  reason: string;
}

/** Kontrakt sędziego: ocena treści na podstawie promptu zwracająca werdykt. */
interface JudgePort {
  judge(prompt: string): Promise<Judgment>;
}

/**
 * Rozstrzyga akceptację wyniku głosowaniem zespołu sędziów według zadanego progu zgód.
 *
 * @param prompt Prompt oceny przekazywany każdemu sędziemu.
 * @param judges Zespół sędziów oceniających prompt niezależnie.
 * @param threshold Minimalna liczba zgód wymagana do akceptacji.
 * @returns Wartość prawda, gdy liczba zgód osiąga próg, w przeciwnym razie fałsz.
 */
async function judgePanel(
  prompt: string,
  judges: JudgePort[],
  threshold: number,
): Promise<boolean> {
  const results = await Promise.all(judges.map((judge) => judge.judge(prompt)));
  const approvals = results.filter((result) => result.approved).length;
  return approvals >= threshold;
}

/**
 * Weryfikuje twierdzenie przeciwstawnie i uznaje je za potwierdzone, gdy liczba obaleń nie osiąga większości.
 *
 * @param claim Twierdzenie poddawane próbie obalenia przez sędziów.
 * @param refuters Zespół sędziów próbujących obalić twierdzenie.
 * @param majority Liczba obaleń, od której twierdzenie uznaje się za obalone.
 * @returns Wartość prawda, gdy twierdzenie nie zostało obalone większością, w przeciwnym razie fałsz.
 */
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

/**
 * Zleca krytykowi wskazanie elementów brakujących w wyniku i zwraca jego werdykt.
 *
 * @param output Wynik poddawany ocenie kompletności.
 * @param critic Sędzia oceniający kompletność wyniku.
 * @returns Werdykt krytyka wraz z uzasadnieniem wskazującym braki.
 */
async function completenessCritic(output: string, critic: JudgePort): Promise<Judgment> {
  return critic.judge("List what is missing from this result: " + output);
}

export { judgePanel, adversarialVerify, completenessCritic };
export type { Judgment, JudgePort };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
