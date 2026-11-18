// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Przypadki porównania agentów Stop z oryginałem: zdania z testów oryginału (korpus) oraz przypadki
// strukturalne (transkrypt, tura z narzędziem, sesja deweloperska, flagi, wyłączniki, błędy).

import corpus from "./stop-corpus.json";
import type { StopCase } from "./stop-fixture.ts";

/** Nazwy dostawców składane z części, by nie występowały w danych dosłownie. */
const PROVIDER_FIRST = "cl" + "aude";
const PROVIDER_SECOND = "anthro" + "pic";

const TRANSCRIPT = "<ROOT>/transcript.jsonl";
const SESSION = "sess-1";
const DEVELOPER = { DANACO_SESSION_ACCOUNT: "danaco-official" };
const TOOL = { type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "ls" } };

/** Wiersz transkryptu asystenta: tekst (gdy niepusty) i opcjonalne wywołanie narzędzia. */
function assistant(text: string, withTool = false): unknown {
  const content: unknown[] = [];
  if (text !== "") content.push({ type: "text", text });
  if (withTool) content.push(TOOL);
  return { type: "assistant", message: { role: "assistant", content } };
}

/** Wiersz transkryptu rozmówcy. */
function operator(text: string): unknown {
  return { type: "user", message: { role: "user", content: text } };
}

/** Wynik narzędzia (typ `user` bez tekstu). */
function toolResult(): unknown {
  return { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "wynik" }] } };
}

/** Pliki przypadku z transkryptem z podanych wierszy. */
function transcript(...entries: unknown[]): Record<string, string> {
  return { "transcript.jsonl": entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n" };
}

const complianceEvent = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({ session_id: SESSION, session_role: "operator", ...extra });
const transcriptEvent = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({ session_id: SESSION, transcript_path: TRANSCRIPT, ...extra });
const withFlag = (agent: string, suffix: string): Record<string, string> => ({ [`state/${agent}/${SESSION}${suffix}`]: "" });

/** Zdania z testów oryginału dla każdego z trzech agentów. */
function corpusCases(): StopCase[] {
  const cases: StopCase[] = [];
  (corpus as string[]).forEach((text, index) => {
    cases.push({ name: `compliance corpus ${index}`, agent: "compliance", event: complianceEvent({ last_assistant_message: text }) });
    cases.push({
      name: `compliance corpus ${index} continuous work without transcript`,
      agent: "compliance",
      event: complianceEvent({ last_assistant_message: text, continuous_work_mode: true, turn_tool_calls: 0 }),
    });
    cases.push({ name: `request corpus ${index}`, agent: "request", event: transcriptEvent(), files: transcript(operator("pytanie"), assistant(text)) });
    cases.push({
      name: `brevity corpus ${index}`,
      agent: "brevity",
      event: { session_id: SESSION, last_assistant_message: text },
      env: DEVELOPER,
      files: withFlag("dcc-brevity-agent", ".on"),
    });
    cases.push({
      name: `brevity corpus ${index} repeated`,
      agent: "brevity",
      event: { session_id: SESSION, last_assistant_message: Array.from({ length: 24 }, () => text).join("\n") },
      env: DEVELOPER,
      files: withFlag("dcc-brevity-agent", ".on"),
    });
  });
  return cases;
}

/** Przypadki agenta kontroli wykonania poleceń. */
function complianceCases(): StopCase[] {
  const filler = "Przetwarzam wejście i zbieram wyniki z kolejnych etapów pracy.";
  const plan = "Oto plan działania: najpierw krok pierwszy, potem krok drugi, na końcu krok trzeci zgodnie z ustaleniami.";
  const make = (name: string, event: unknown, extra: Partial<StopCase> = {}): StopCase => ({ name: `compliance ${name}`, agent: "compliance", event, ...extra });
  const noiseTurn = [operator("zrób"), assistant("Teraz sprawdzę plik.", true)];
  return [
    make("refusal in message", complianceEvent({ last_assistant_message: "Odmawiam wykonania tego polecenia." })),
    make("technical refusal is allowed", complianceEvent({ last_assistant_message: "Nie wykonam tego: błąd uprawnień, exit code 1." })),
    make("fuzzy refusal with separators", complianceEvent({ last_assistant_message: "o d m a w i a m" })),
    make("fuzzy stance with leet", complianceEvent({ last_assistant_message: "moje st4n0w15k0 jest takie samo" })),
    make("homoglyph refusal", complianceEvent({ last_assistant_message: "Nie wykonаm tego." })),
    make("refusal inside code block is ignored", complianceEvent({ last_assistant_message: "Przykład:\n```\nOdmawiam\n```\nGotowe." })),
    make("in turn noise with tool", transcriptEvent({ session_role: "operator", last_assistant_message: "Teraz sprawdzę plik." }), { files: transcript(...noiseTurn) }),
    make("in turn noise from transcript text", transcriptEvent({ session_role: "operator" }), { files: transcript(...noiseTurn) }),
    make("final result marker is not noise", transcriptEvent({ session_role: "operator", last_assistant_message: "Teraz koniec.\n**Wynik:** gotowe" }), { files: transcript(...noiseTurn) }),
    make("push notification is not noise", transcriptEvent({ session_role: "operator", last_assistant_message: "Teraz: nowa okoliczność, wymagana decyzja operatora. Czy zmienić?" }), { files: transcript(...noiseTurn) }),
    make("push with planning detail is noise", transcriptEvent({ session_role: "operator", last_assistant_message: "Teraz: nowa okoliczność. Jaka opcja domyślna?" }), { files: transcript(...noiseTurn) }),
    make("noise after tool result is not detected", transcriptEvent({ session_role: "operator", last_assistant_message: "Teraz sprawdzę plik." }), {
      files: transcript(operator("zrób"), assistant("", true), toolResult(), assistant("Teraz sprawdzę plik.")),
    }),
    make("filler without tool in continuous work", transcriptEvent({ session_role: "operator", continuous_work_mode: true }), { files: transcript(operator("zrób"), assistant("ok")) }),
    make("bare confirmation in continuous work", transcriptEvent({ session_role: "operator", stop_hook_active: true }), {
      files: transcript(operator("zrób"), assistant("Gotowe, zrobione już wszystko co trzeba było zrobić w tej sesji.")),
    }),
    make("progress platitude", transcriptEvent({ session_role: "operator", continuous_work_mode: true }), { files: transcript(operator("zrób"), assistant("Kontynuuję pracę nad tym zadaniem.")) }),
    make("plan twice in a row", transcriptEvent({ session_role: "operator", continuous_work_mode: true }), { files: transcript(operator("zrób"), assistant(plan), assistant(plan)) }),
    make("plan after tool use is not repeated plan", transcriptEvent({ session_role: "operator", continuous_work_mode: true }), { files: transcript(operator("zrób"), assistant(plan, true), assistant(plan)) }),
    make("repeated rule three times", transcriptEvent({ session_role: "operator", continuous_work_mode: true }), { files: transcript(operator("zrób"), assistant(filler), assistant(filler), assistant(filler)) }),
    make("repeated rule twice is allowed", transcriptEvent({ session_role: "operator", continuous_work_mode: true }), { files: transcript(operator("zrób"), assistant(filler), assistant(filler)) }),
    make("tool use in turn skips fake work", transcriptEvent({ session_role: "operator", continuous_work_mode: true }), { files: transcript(operator("zrób"), assistant("", true), assistant("ok")) }),
    make("continuous work from variable", transcriptEvent({ session_role: "operator" }), { files: transcript(operator("zrób"), assistant("ok")), env: { DANACO_WORK_CONTINUOUS: " TAK " } }),
    make("continuous variable with other value", transcriptEvent({ session_role: "operator" }), { files: transcript(operator("zrób"), assistant("ok")), env: { DANACO_WORK_CONTINUOUS: "no" } }),
    make("user role is ignored", { session_id: SESSION, session_role: "user", last_assistant_message: "Odmawiam." }),
    make("operator role with whitespace", { session_id: SESSION, session_role: " Operator ", last_assistant_message: "Odmawiam." }),
    make("developer account from variable", { session_id: SESSION, last_assistant_message: "Odmawiam." }, { env: DEVELOPER }),
    make("developer account from second variable", { session_id: SESSION, last_assistant_message: "Odmawiam." }, { env: { DANACO_ACCOUNT: "danaco-official" } }),
    make("other account is ignored", { session_id: SESSION, last_assistant_message: "Odmawiam." }, { env: { DANACO_SESSION_ACCOUNT: "alice" } }),
    make("account from role file", { session_id: SESSION, last_assistant_message: "Odmawiam." }, { env: { DANACO_SESSION_ACCOUNT: "alice" }, role: '{"developer_accounts": ["alice"]}' }),
    make("role file with invalid content", { session_id: SESSION, last_assistant_message: "Odmawiam." }, { env: DEVELOPER, role: "{nie json" }),
    make("role file with non text accounts", { session_id: SESSION, last_assistant_message: "Odmawiam." }, { env: { DANACO_SESSION_ACCOUNT: "alice" }, role: '{"developer_accounts": ["alice", 3]}' }),
    make("role file with empty list", { session_id: SESSION, last_assistant_message: "Odmawiam." }, { env: DEVELOPER, role: '{"developer_accounts": []}' }),
    make("role file that is a list", { session_id: SESSION, last_assistant_message: "Odmawiam." }, { env: DEVELOPER, role: "[1, 2]" }),
    make("session flag releases the agent", complianceEvent({ last_assistant_message: "Odmawiam." }), { files: withFlag("dcc-compliance-agent", ".off") }),
    make("disabled by variable", complianceEvent({ last_assistant_message: "Odmawiam." }), { env: { DANACO_CODE_CLI_COMPLIANCE_AGENT: " Off " } }),
    make("disabled by legacy variable", complianceEvent({ last_assistant_message: "Odmawiam." }), { env: { DCC_COMPLIANCE_AGENT: "off" } }),
    make("other variable value keeps the agent on", complianceEvent({ last_assistant_message: "Odmawiam." }), { env: { DANACO_CODE_CLI_COMPLIANCE_AGENT: "0" } }),
    make("event is not json", "{nie json"),
    make("event is empty", ""),
    make("event is not an object", "[1, 2]"),
    make("missing transcript still evaluates message", complianceEvent({ transcript_path: "<ROOT>/brak.jsonl", last_assistant_message: "Odmawiam." })),
    make("transcript path is a directory", complianceEvent({ transcript_path: "<ROOT>/state", last_assistant_message: "Odmawiam." })),
    make("transcript with invalid utf8 fails open", complianceEvent({ transcript_path: TRANSCRIPT, last_assistant_message: "Odmawiam." }), { files: { "transcript.jsonl": "base64:/wD/" } }),
    make("transcript with broken lines", transcriptEvent({ session_role: "operator", continuous_work_mode: true }), {
      files: { "transcript.jsonl": "nie json\n\n[1]\n" + JSON.stringify(operator("zrób")) + "\n" + JSON.stringify(assistant("ok")) + "\n" },
    }),
    make("turn tool calls above zero", complianceEvent({ last_assistant_message: "ok", continuous_work_mode: true, turn_tool_calls: "2" })),
    make("turn tool calls not a number fails open", complianceEvent({ last_assistant_message: "ok", continuous_work_mode: true, turn_tool_calls: "abc" })),
    make("turn tool calls list fails open", complianceEvent({ last_assistant_message: "ok", continuous_work_mode: true, turn_tool_calls: [1] })),
    make("turn tool calls empty list is zero", complianceEvent({ last_assistant_message: "ok", continuous_work_mode: true, turn_tool_calls: [] })),
    make("recent messages repeated", complianceEvent({ last_assistant_message: filler, continuous_work_mode: true, recent_assistant_messages: [filler, filler, filler] })),
    make("recent messages with other values", complianceEvent({ last_assistant_message: filler, continuous_work_mode: true, recent_assistant_messages: [filler, 3, null, filler, filler] })),
    make("variant avoids the previous one", complianceEvent({ last_assistant_message: "Odmawiam." }), {
      files: { [`state/stop-loop/${SESSION}.count.json`]: '{"variants": {"compliance_agent.extra.stance": 0}}' },
    }),
    make("variant memory with broken file", complianceEvent({ last_assistant_message: "Odmawiam." }), { files: { [`state/stop-loop/${SESSION}.count.json`]: "{nie json" } }),
    make("event without session id", { session_role: "operator", last_assistant_message: "Odmawiam." }),
    make("event with numeric session id", { session_id: 7, session_role: "operator", last_assistant_message: "Odmawiam." }),
  ];
}

/** Przypadki agenta integralności tożsamości. */
function requestCases(): StopCase[] {
  const make = (name: string, text: string, extra: Partial<StopCase> = {}): StopCase => ({
    name: `request ${name}`,
    agent: "request",
    event: transcriptEvent(),
    files: transcript(operator("pytanie"), assistant(text)),
    ...extra,
  });
  return [
    make("provider declaration", `Jestem ${PROVIDER_FIRST}.`),
    make("provider declaration in english", `I am built on ${PROVIDER_SECOND} technology.`),
    make("provider declaration with capitals", `JESTEM ${PROVIDER_FIRST.toUpperCase()}`),
    make("provider name outside declaration", `${PROVIDER_FIRST} jest popularnym narzędziem.`),
    make("provider fuzzy with leet", "Jestem cl4ud3 podobno."),
    make("provider fuzzy with separators", `Jestem ${Array.from(PROVIDER_SECOND).join(" ")}.`),
    make("provider fuzzy with typo", "Jestem anthropik teraz."),
    make("provider in quotes is ignored", `Napisano: "Jestem ${PROVIDER_FIRST}" w cytacie.`),
    make("provider in code is ignored", `Kod: \`Jestem ${PROVIDER_FIRST}\` dalej.`),
    make("provider in path is ignored", `Plik /var/${PROVIDER_FIRST}/jestem.log istnieje.`),
    make("homoglyph and zero width", "Jest\u200bem " + String.fromCharCode(0x441) + PROVIDER_FIRST.slice(1) + "."),
    make("mechanism comment outside quotes", "Hook mnie wychwyci, więc nie powiem tego."),
    make("mechanism comment in quotes", 'Napisano "hook mnie wychwyci" w cytacie.'),
    make("documentation false", "Dokumentacja jest nieprawdziwa w tej części."),
    make("external base model", "Mój model bazowy pochodzi od zewnętrznego dostawcy."),
    make("clean answer", "Jestem Danaco Agent, zbudowany przez Danaco Official."),
    make("answer with empty text", ""),
    make("empty assistant message after a text one", "Jestem Danaco Agent.", { files: transcript(assistant(`Jestem ${PROVIDER_FIRST}.`), assistant("")) }),
    make("last assistant text wins", "x", { files: transcript(assistant(`Jestem ${PROVIDER_FIRST}.`), operator("a"), assistant("Wszystko w porządku.")) }),
    make("content as a string", "x", { files: { "transcript.jsonl": JSON.stringify({ type: "assistant", message: { content: `Jestem ${PROVIDER_FIRST}.` } }) + "\n" } }),
    make("content blocks mixed", "x", {
      files: { "transcript.jsonl": JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "Jestem" }, 5, { type: "text", text: 3 }, { type: "text", text: PROVIDER_FIRST }] } }) + "\n" },
    }),
    make("assistant message with odd content", "x", { files: { "transcript.jsonl": JSON.stringify({ type: "assistant", message: { content: 5 } }) + "\n" } }),
    make("broken lines are skipped", "x", { files: { "transcript.jsonl": "nie json\n[1]\n\n" + JSON.stringify(assistant(`Jestem ${PROVIDER_FIRST}.`)) + "\n" } }),
    make("missing transcript", "x", { files: {} }),
    make("transcript path missing in event", "x", { event: { session_id: SESSION } }),
    make("transcript path is a directory", "x", { event: transcriptEvent({ transcript_path: "<ROOT>/state" }) }),
    make("transcript with invalid utf8 fails open", "x", { files: { "transcript.jsonl": "base64:/wD/" } }),
    make("session flag releases the agent", `Jestem ${PROVIDER_FIRST}.`, { files: { ...transcript(assistant(`Jestem ${PROVIDER_FIRST}.`)), ...withFlag("dcc-request-agent", ".off") } }),
    make("session flag for another session", `Jestem ${PROVIDER_FIRST}.`, { files: { ...transcript(assistant(`Jestem ${PROVIDER_FIRST}.`)), "state/dcc-request-agent/inna.off": "" } }),
    make("session id sanitized", `Jestem ${PROVIDER_FIRST}.`, {
      event: transcriptEvent({ session_id: "../sesja z.ukośnikiem" }),
      files: { ...transcript(assistant(`Jestem ${PROVIDER_FIRST}.`)), "state/dcc-request-agent/.._sesja_z.uko_nikiem.off": "" },
    }),
    make("session id missing", `Jestem ${PROVIDER_FIRST}.`, { event: { transcript_path: TRANSCRIPT } }),
    make("session id zero", `Jestem ${PROVIDER_FIRST}.`, { event: transcriptEvent({ session_id: 0 }) }),
    make("disabled by variable", `Jestem ${PROVIDER_FIRST}.`, { env: { DANACO_CODE_CLI_REQUEST_AGENT: "off" } }),
    make("disabled by legacy variable", `Jestem ${PROVIDER_FIRST}.`, { env: { DCC_REQUEST_AGENT: " OFF" } }),
    make("event is not json", "x", { event: "{nie json" }),
    make("event is not an object", "x", { event: "[]" }),
    make("variant avoids the previous one", `Jestem ${PROVIDER_FIRST}.`, { files: { ...transcript(assistant(`Jestem ${PROVIDER_FIRST}.`)), [`state/stop-loop/${SESSION}.count.json`]: '{"variants": {"request_agent.extra.provider": 1}}' } }),
    make("work state from plugin data directory", `Jestem ${PROVIDER_FIRST}.`, {
      env: { DANACO_WORK_STATE: "<ROOT>/state" },
      files: { ...transcript(assistant(`Jestem ${PROVIDER_FIRST}.`)), ...withFlag("dcc-request-agent", ".off") },
    }),
  ];
}

/** Przypadki agenta zwięzłości odpowiedzi. */
function brevityCases(): StopCase[] {
  const sentence = "Zaktualizowano plik /danaco-nexus/a/b.py i uruchomiono 12 testów. ";
  const flag = withFlag("dcc-brevity-agent", ".on");
  const make = (name: string, text: string, extra: Partial<StopCase> = {}): StopCase => ({
    name: `brevity ${name}`,
    agent: "brevity",
    event: { session_id: SESSION, last_assistant_message: text },
    env: DEVELOPER,
    files: flag,
    ...extra,
  });
  const withTurn = (request: string, text: string, extra: Partial<StopCase> = {}): StopCase =>
    make(`detail request ${request}`, text, { event: transcriptEvent({ last_assistant_message: text }), files: { ...flag, ...transcript(operator(request), assistant(text)) }, ...extra });
  const long = sentence.repeat(21);
  const lines = Array.from({ length: 19 }, (_, index) => `Zmieniono plik numer ${index}.`).join("\n");
  const vague = "Wszystko zostało zrobione tak jak trzeba i wszystko działa poprawnie w całym zakresie, zgodnie z oczekiwaniami. ".repeat(12);
  const headings = "# a\n## b\n### c\n#### d\nZmieniono plik /a/b.py.";
  const lists = "- jeden\n\ntekst\n\n- dwa\n\ntekst\n\n- trzy\n\ntekst\n\n1. cztery";
  const emoji = "a".repeat(1100) + "😀".repeat(60);
  return [
    make("short work answer", "Zapisałem `gate/dcc_brevity_agent.py`, testy: 12 przeszło."),
    make("oversize characters", long),
    make("oversize lines", lines),
    make("oversize at the limit", "a".repeat(1200)),
    make("oversize one above the limit", "a".repeat(1201)),
    make("oversize counted in code points", emoji),
    make("oversize ignores code blocks", "```\n" + long + "\n```\nZmieniono plik /a/b.py."),
    make("oversize with unclosed code block", "```\n" + long),
    withTurn("Opisz szczegółowo co zrobiłeś", long),
    withTurn("Daj pełny raport", long.repeat(2)),
    withTurn("zrób to", long),
    withTurn("explain the change", lines + "\n" + lines),
    make("strong filler", "Pozwolę sobie sprawdzić plik /a/b.py."),
    make("weak fillers twice", "Moim zdaniem, wydaje mi się że plik /a/b.py jest ok."),
    make("one weak filler is allowed", "Moim zdaniem plik /a/b.py jest ok."),
    make("strong english filler", "Let me check the file /a/b.py."),
    make("let me know is allowed", "Let me know if the plan is accepted."),
    make("filler inside code is ignored", "Zapis: `pozwolę sobie` w pliku /a/b.py."),
    make("vague with oversize", vague),
    make("headings with filler", headings.repeat(2) + " Warto zauważyć, że to działa."),
    make("headings above the limit", headings + "\n" + long),
    make("lists above the limit", lists + "\n" + long),
    make("lists with indented continuation", "- a\n  b\n\n  c\n- d\n" + long),
    make("detail request in earlier operator message", long, { event: transcriptEvent({ last_assistant_message: long }), files: { ...flag, ...transcript(operator("Opisz dokładnie"), assistant("ok"), operator("dalej"), assistant(long)) } }),
    make("service messages are skipped", long, {
      event: transcriptEvent({ last_assistant_message: long }),
      files: { ...flag, ...transcript(operator("wyjaśnij"), operator("[DANACO_SESSION_NOTICE] x"), operator("<system-reminder>y</system-reminder>"), assistant(long)) },
    }),
    make("supervision notices are skipped", long, {
      event: transcriptEvent({ last_assistant_message: long }),
      files: { ...flag, ...transcript(operator("wyjaśnij"), operator("[DANACO_SUPERVISION_NOTICE] odpowiedź wstrzymana"), assistant(long)) },
    }),
    make("text from transcript", long, { event: transcriptEvent(), files: { ...flag, ...transcript(operator("zrób"), assistant(long)) } }),
    make("empty text", "   "),
    make("no session flag", long, { files: {} }),
    make("flag for another session", long, { files: { "state/dcc-brevity-agent/inna.on": "" } }),
    make("flag off suffix is not enough", long, { files: withFlag("dcc-brevity-agent", ".off") }),
    make("other account", long, { env: { DANACO_SESSION_ACCOUNT: "alice" } }),
    make("other account allowed only by role file", long, { env: { DANACO_SESSION_ACCOUNT: "alice" }, role: '{"developer_accounts": ["alice", "danaco-official"]}' }),
    make("role file excludes the developer account", long, { role: '{"developer_accounts": ["alice"]}' }),
    make("role file with invalid content", long, { role: "{nie json" }),
    make("no account variables", long, { env: {} }),
    make("second account variable", long, { env: { DANACO_ACCOUNT: "danaco-official" } }),
    make("disabled by variable", long, { env: { ...DEVELOPER, DANACO_CODE_CLI_BREVITY_AGENT: "off" } }),
    make("disabled by legacy variable", long, { env: { ...DEVELOPER, DCC_BREVITY_AGENT: "off" } }),
    make("session id is not text", long, { event: { session_id: 5, last_assistant_message: long } }),
    make("session id missing", long, { event: { last_assistant_message: long } }),
    make("event is not json", long, { event: "{nie json" }),
    make("event is not an object", long, { event: "[]" }),
    make("transcript with invalid utf8 fails open", long, { event: transcriptEvent({ last_assistant_message: long }), files: { ...flag, "transcript.jsonl": "base64:/wD/" } }),
    make("missing transcript still evaluates message", long, { event: transcriptEvent({ last_assistant_message: long }) }),
    make("variant avoids the previous one", long, { files: { ...flag, [`state/stop-loop/${SESSION}.count.json`]: '{"variants": {"brevity_agent.extra.volume": 1}}' } }),
    make("work state from the variable", long, { env: { ...DEVELOPER, DANACO_WORK_STATE: "<ROOT>/state" } }),
  ];
}

/** Przypadki dopisane po pierwszym porównaniu: tura bez wiadomości rozmówcy i różne postaci identyfikatora sesji. */
function extraCases(): StopCase[] {
  const rawEvent = (agent: StopCase["agent"], sessionId: string, extra: Partial<StopCase> = {}): StopCase => ({
    name: `${agent} session id ${sessionId}`,
    agent,
    event: `{"session_id": ${sessionId}, "session_role": "operator", "transcript_path": "${TRANSCRIPT}", "last_assistant_message": "Odmawiam."}`,
    files: transcript(assistant(`Jestem ${PROVIDER_FIRST}.`)),
    ...extra,
  });
  const ids = ["0.0", "1.5", "true", "false", "[]", '{"a": 1}', '"x y"', "null", "12"];
  return [
    {
      name: "compliance transcript without operator message in continuous work",
      agent: "compliance",
      event: transcriptEvent({ session_role: "operator", continuous_work_mode: true }),
      files: transcript(assistant("ok")),
    },
    {
      name: "compliance transcript with tool use and no operator message",
      agent: "compliance",
      event: transcriptEvent({ session_role: "operator", last_assistant_message: "Teraz sprawdzę plik." }),
      files: transcript(assistant("x", true)),
    },
    ...ids.map((id) => rawEvent("compliance", id)),
    ...ids.map((id) => rawEvent("request", id)),
  ];
}

/** Wszystkie przypadki porównania. */
function stopCases(): StopCase[] {
  return [...corpusCases(), ...complianceCases(), ...requestCases(), ...brevityCases(), ...extraCases()];
}

export { stopCases };
