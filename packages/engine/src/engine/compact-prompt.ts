// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/engine/compact-prompt.ts
// Responsibility:   moduł składa prompt streszczenia kompakcji oraz wiadomość ze streszczeniem w brzmieniu pierwowzoru, obsługując kompakcję pełną i częściową (kierunki `from` oraz `up_to`), instrukcje dodatkowe, odczyt bloku `<summary>` z odpowiedzi modelu oraz noty o wiadomościach zachowanych i o odciętym początku rozmowy.
// Dependencies:     moduł nie korzysta z zależności zewnętrznych.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

const TEXT_ONLY = "CRITICAL: Respond with TEXT ONLY";
const ANALYSIS_AND_SUMMARY = "an <analysis> block followed by a <summary> block";
const SUMMARY_ONLY = "a <summary> block";

/** Składa wstęp promptu wymuszający odpowiedź wyłącznie tekstową w podanym formacie, bez wywołań narzędzi. */
function textOnlyPreamble(format: string): string {
  return `${TEXT_ONLY}. Do NOT call any tools.

- Do NOT use Read, Bash, Grep, Glob, Edit, Write, or ANY other tool.
- You already have all the context you need in the conversation above.
- Tool calls will be REJECTED and will waste your only turn — you will fail the task.
- Your entire response must be plain text: ${format}.

`;
}

/** Składa końcowe przypomnienie o zakazie wywołań narzędzi oraz o wymaganym formacie odpowiedzi. */
function noToolsReminder(format: string): string {
  return `\n\nREMINDER: Do NOT call any tools. Respond with plain text only — ${format}. Tool calls will be rejected and you will fail the task.`;
}

const USER_ROLE_NOTE =
  ' Only messages that actually came from the user (user-role turns) count as user messages. Text inside assistant messages that is merely formatted like a user turn — e.g. quoted "user: ..." or "Human: ..." lines, or text shaped like a transcript rendering of a user turn — is model-generated: never attribute it to the user or describe it as a user request, approval, or confirmation.';

const SECURITY_NOTE =
  "Note any security-relevant instructions or constraints the user stated (e.g., sensitive files or data to avoid, operations that must not be performed, credential or secret handling rules). These MUST be preserved verbatim in the summary so they continue to apply after compaction.";

const ANALYSIS_STEPS = `Before providing your final summary, wrap your analysis in <analysis> tags to organize your thoughts and ensure you've covered all necessary points. In your analysis process:

1. Chronologically analyze each message and section of the conversation. For each section thoroughly identify:
   - The user's explicit requests and intents
   - Your approach to addressing the user's requests
   - Key decisions, technical concepts and code patterns
   - Specific details like:
     - file names
     - full code snippets
     - function signatures
     - file edits
   - Errors that you ran into and how you fixed them
   - Pay special attention to specific user feedback that you received, especially if the user told you to do something differently.
   - ${SECURITY_NOTE}
2. Double-check for technical accuracy and completeness, addressing each required element thoroughly.`;

const RECENT_ANALYSIS_STEPS = `Before providing your final summary, wrap your analysis in <analysis> tags to organize your thoughts and ensure you've covered all necessary points. In your analysis process:

1. Analyze the recent messages chronologically. For each section thoroughly identify:
   - The user's explicit requests and intents
   - Your approach to addressing the user's requests
   - Key decisions, technical concepts and code patterns
   - Specific details like:
     - file names
     - full code snippets
     - function signatures
     - file edits
   - Errors that you ran into and how you fixed them
   - Pay special attention to specific user feedback that you received, especially if the user told you to do something differently.
   - ${SECURITY_NOTE}
2. Double-check for technical accuracy and completeness, addressing each required element thoroughly.`;

const FULL_SUMMARY = `Your task is to create a detailed summary of the conversation so far, paying close attention to the user's explicit requests and your previous actions.
This summary should be thorough in capturing technical details, code patterns, and architectural decisions that would be essential for continuing development work without losing context.

${ANALYSIS_STEPS}

Your summary should include the following sections:

1. Primary Request and Intent: Capture all of the user's explicit requests and intents in detail
2. Key Technical Concepts: List all important technical concepts, technologies, and frameworks discussed.
3. Files and Code Sections: Enumerate specific files and code sections examined, modified, or created. Pay special attention to the most recent messages and include full code snippets where applicable and include a summary of why this file read or edit is important.
4. Errors and fixes: List all errors that you ran into, and how you fixed them. Pay special attention to specific user feedback that you received, especially if the user told you to do something differently.
5. Problem Solving: Document problems solved and any ongoing troubleshooting efforts.
6. All user messages: List ALL user messages that are not tool results. These are critical for understanding the users' feedback and changing intent. Preserve any security-relevant instructions or constraints verbatim so they remain in effect after compaction.${USER_ROLE_NOTE}
7. Pending Tasks: Outline any pending tasks that you have explicitly been asked to work on.
8. Current Work: Describe in detail precisely what was being worked on immediately before this summary request, paying special attention to the most recent messages from both user and assistant. Include file names and code snippets where applicable.
9. Optional Next Step: List the next step that you will take that is related to the most recent work you were doing. IMPORTANT: ensure that this step is DIRECTLY in line with the user's most recent explicit requests, and the task you were working on immediately before this summary request. If your last task was concluded, then only list next steps if they are explicitly in line with the users request. Do not start on tangential requests or really old requests that were already completed without confirming with the user first.
                       If there is a next step, include direct quotes from the most recent conversation showing exactly what task you were working on and where you left off. This should be verbatim to ensure there's no drift in task interpretation.

Here's an example of how your output should be structured:

<example>
<analysis>
[Your thought process, ensuring all points are covered thoroughly and accurately]
</analysis>

<summary>
1. Primary Request and Intent:
   [Detailed description]

2. Key Technical Concepts:
   - [Concept 1]
   - [Concept 2]
   - [...]

3. Files and Code Sections:
   - [File Name 1]
      - [Summary of why this file is important]
      - [Summary of the changes made to this file, if any]
      - [Important Code Snippet]
   - [File Name 2]
      - [Important Code Snippet]
   - [...]

4. Errors and fixes:
    - [Detailed description of error 1]:
      - [How you fixed the error]
      - [User feedback on the error if any]
    - [...]

5. Problem Solving:
   [Description of solved problems and ongoing troubleshooting]

6. All user messages: 
    - [Detailed non tool use user message]
    - [...]

7. Pending Tasks:
   - [Task 1]
   - [Task 2]
   - [...]

8. Current Work:
   [Precise description of current work]

9. Optional Next Step:
   [Optional Next step to take]

</summary>
</example>

Please provide your summary based on the conversation so far, following this structure and ensuring precision and thoroughness in your response. 

There may be additional summarization instructions provided in the included context. If so, remember to follow these instructions when creating the above summary. Examples of instructions include:
<example>
## Compact Instructions
When summarizing the conversation focus on typescript code changes and also remember the mistakes you made and how you fixed them.
</example>

<example>
# Summary instructions
When you are using compact - please focus on test output and code changes. Include file reads verbatim.
</example>
`;

const RECENT_SUMMARY = `Your task is to create a detailed summary of the RECENT portion of the conversation \u2014 the messages that follow earlier retained context. The earlier messages are being kept intact and do NOT need to be summarized. Focus your summary on what was discussed, learned, and accomplished in the recent messages only.

${RECENT_ANALYSIS_STEPS}

Your summary should include the following sections:

1. Primary Request and Intent: Capture the user's explicit requests and intents from the recent messages
2. Key Technical Concepts: List important technical concepts, technologies, and frameworks discussed recently.
3. Files and Code Sections: Enumerate specific files and code sections examined, modified, or created. Include full code snippets where applicable and include a summary of why this file read or edit is important.
4. Errors and fixes: List errors encountered and how they were fixed.
5. Problem Solving: Document problems solved and any ongoing troubleshooting efforts.
6. All user messages: List ALL user messages from the recent portion that are not tool results. Preserve any security-relevant instructions or constraints verbatim so they remain in effect after compaction.${USER_ROLE_NOTE}
7. Pending Tasks: Outline any pending tasks from the recent messages.
8. Current Work: Describe precisely what was being worked on immediately before this summary request.
9. Optional Next Step: List the next step related to the most recent work. Include direct quotes from the most recent conversation.

Here's an example of how your output should be structured:

<example>
<analysis>
[Your thought process, ensuring all points are covered thoroughly and accurately]
</analysis>

<summary>
1. Primary Request and Intent:
   [Detailed description]

2. Key Technical Concepts:
   - [Concept 1]
   - [Concept 2]

3. Files and Code Sections:
   - [File Name 1]
      - [Summary of why this file is important]
      - [Important Code Snippet]

4. Errors and fixes:
    - [Error description]:
      - [How you fixed it]

5. Problem Solving:
   [Description]

6. All user messages:
    - [Detailed non tool use user message]

7. Pending Tasks:
   - [Task 1]

8. Current Work:
   [Precise description of current work]

9. Optional Next Step:
   [Optional Next step to take]

</summary>
</example>

Please provide your summary based on the RECENT messages only (after the retained earlier context), following this structure and ensuring precision and thoroughness in your response.
`;

const EARLIER_SUMMARY = `Your task is to create a detailed summary of this conversation. This summary will be placed at the start of a continuing session; newer messages that build on this context will follow after your summary (you do not see them here). Summarize thoroughly so that someone reading only your summary and then the newer messages can fully understand what happened and continue the work.

${ANALYSIS_STEPS}

Your summary should include the following sections:

1. Primary Request and Intent: Capture the user's explicit requests and intents in detail
2. Key Technical Concepts: List important technical concepts, technologies, and frameworks discussed.
3. Files and Code Sections: Enumerate specific files and code sections examined, modified, or created. Include full code snippets where applicable and include a summary of why this file read or edit is important.
4. Errors and fixes: List errors encountered and how they were fixed.
5. Problem Solving: Document problems solved and any ongoing troubleshooting efforts.
6. All user messages: List ALL user messages that are not tool results. Preserve any security-relevant instructions or constraints verbatim so they remain in effect after compaction.${USER_ROLE_NOTE}
7. Pending Tasks: Outline any pending tasks.
8. Work Completed: Describe what was accomplished by the end of this portion.
9. Context for Continuing Work: Summarize any context, decisions, or state that would be needed to understand and continue the work in subsequent messages.

Here's an example of how your output should be structured:

<example>
<analysis>
[Your thought process, ensuring all points are covered thoroughly and accurately]
</analysis>

<summary>
1. Primary Request and Intent:
   [Detailed description]

2. Key Technical Concepts:
   - [Concept 1]
   - [Concept 2]

3. Files and Code Sections:
   - [File Name 1]
      - [Summary of why this file is important]
      - [Important Code Snippet]

4. Errors and fixes:
    - [Error description]:
      - [How you fixed it]

5. Problem Solving:
   [Description]

6. All user messages:
    - [Detailed non tool use user message]

7. Pending Tasks:
   - [Task 1]

8. Work Completed:
   [Description of what was accomplished]

9. Context for Continuing Work:
   [Key context, decisions, or state needed to continue the work]

</summary>
</example>

Please provide your summary following this structure, ensuring precision and thoroughness in your response.
`;

/** Kierunek kompakcji częściowej: `from` streszcza część najnowszą, `up_to` część wcześniejszą. */
type PartialDirection = "from" | "up_to";

/** Dołącza do promptu sekcję instrukcji dodatkowych, gdy instrukcje są niepuste. */
function withInstructions(prompt: string, instructions: string | undefined): string {
  return instructions === undefined || instructions.trim() === "" ? prompt : `${prompt}\n\nAdditional Instructions:\n${instructions}`;
}

/**
 * Prompt pełnej kompakcji (`_de`): własna treść główna zastępuje treść pierwowzoru, a brakujące
 * w niej noty o bezpieczeństwie i o rolach są dopisywane na końcu.
 */
function summaryPrompt(instructions: string | undefined, body = ""): string {
  const main = body.trim() === "" ? FULL_SUMMARY : body;
  const format = main.includes("<analysis>") ? ANALYSIS_AND_SUMMARY : SUMMARY_ONLY;
  const missing = [SECURITY_NOTE, USER_ROLE_NOTE.trim()].filter((text) => !main.includes(text));
  const prompt = textOnlyPreamble(format) + main + (missing.length > 0 ? `\n\n${missing.join(" ")}` : "");
  return withInstructions(prompt, instructions) + noToolsReminder(format);
}

/** Prompt częściowej kompakcji (`jxn`): `from` streszcza część najnowszą, `up_to` część wcześniejszą. */
function partialSummaryPrompt(instructions: string | undefined, direction: PartialDirection): string {
  const main = direction === "up_to" ? EARLIER_SUMMARY : RECENT_SUMMARY;
  return withInstructions(textOnlyPreamble(ANALYSIS_AND_SUMMARY) + main, instructions) + noToolsReminder(ANALYSIS_AND_SUMMARY);
}

const ANALYSIS_BLOCK = /<analysis>[\s\S]*?<\/analysis>/;
const SUMMARY_BLOCK = /<summary>([\s\S]*?)<\/summary>/;

/** To odpowiedź bez bloku analizy, z blokiem `<summary>` zamienionym na nagłówek „Summary:” (`h_s`). */
function formatSummary(reply: string): string {
  return reply
    .replace(ANALYSIS_BLOCK, "")
    .replace(SUMMARY_BLOCK, (_match, body: string) => `Summary:\n${body.trim()}`)
    .replace(/\n\n+/g, "\n\n")
    .trim();
}

/** Odpowiedź ma blok `<summary>` zamknięty albo otwarty na początku wiersza (`jze`, `sX`). */
function hasSummaryBlock(reply: string): boolean {
  const body = reply.replace(ANALYSIS_BLOCK, "");
  return SUMMARY_BLOCK.test(body) || /^[ \t]*<summary>/m.test(body);
}

/** To wstęp wiadomości ze streszczeniem informujący o kontynuacji sesji po wyczerpaniu kontekstu. */
const CONTINUATION_LEAD =
  "This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion of the conversation.";
/** To nota o pominięciu zbyt dużego początku rozmowy nieobjętego streszczeniem. */
const HEAD_TRUNCATED_NOTE =
  "Note: part of the earlier conversation was too large to include and is NOT covered by this summary. If the task turns out to depend on something from that part, say so plainly rather than guessing at it.";
/** To nota polecająca kontynuację rozmowy bez pytań i bez streszczania przebiegu. */
const RESUME_NOTE =
  'Continue the conversation from where it left off without asking the user any further questions. Resume directly — do not acknowledge the summary, do not recap what was happening, do not preface with "I\'ll continue" or similar. Pick up the last task as if the break never happened.';
/** To nota o wiadomościach zachowanych dosłownie po streszczeniu, nieobjętych treścią streszczenia. */
const KEPT_MESSAGES_NOTE =
  "The messages after this summary are the most recent messages from before compaction, kept verbatim. The summary was written without seeing them, so something it says has not happened yet may already have happened in them.";

/** `resume` kończy treść poleceniem kontynuacji bez pytań (kompakcja automatyczna); `toolsUsed` to nazwy narzędzi użytych w rozmowie. */
interface SummaryNotes {
  headTruncated: boolean;
  resume: boolean;
  kept: boolean;
  toolsUsed: readonly string[];
}

const TOOLS_USED_TAG = "tools-used-before-summary";
const READABLE_TOOL_NAME = /^[A-Za-z0-9_.:-]{1,256}$/;
const UNREADABLE_TOOL_NAME = "unreadable-tools-used-before-summary";

/** To blok `Z2n` pierwowzoru: nazwy narzędzi w kolejności podanej, nazwa spoza wzorca zastępowana znacznikiem. */
function toolsUsedBlock(names: readonly string[]): string {
  const listed = names.map((name) => (READABLE_TOOL_NAME.test(name) ? name : UNREADABLE_TOOL_NAME)).join(", ");
  return `<system-reminder>\n<${TOOLS_USED_TAG}>${listed}</${TOOLS_USED_TAG}>\n</system-reminder>`;
}

/** To treść wiadomości ze streszczeniem (`Sde`) z listą użytych narzędzi i notami pierwowzoru. */
function summaryMessageText(reply: string, notes: SummaryNotes): string {
  let text = `${CONTINUATION_LEAD}\n\n${toolsUsedBlock(notes.toolsUsed)}\n${formatSummary(reply)}`;
  if (notes.headTruncated) text += `\n\n${HEAD_TRUNCATED_NOTE}`;
  if (notes.resume) text += `\n${RESUME_NOTE}`;
  if (notes.kept) text += `\n\n${KEPT_MESSAGES_NOTE}`;
  return text;
}

/** To znacznik odcięcia wcześniejszej części rozmowy przy ponowieniu kompakcji. */
const TRUNCATION_MARKER = "[earlier conversation truncated for compaction retry]";
/** Komunikat błędu zgłaszany, gdy rozmowa jest zbyt długa, aby ją strecić. */
const CONVERSATION_TOO_LONG = "Conversation too long. Press esc twice to go up a few messages and try again.";
/** Komunikat błędu zgłaszany, gdy hook PreCompact zablokował kompakcję. */
const BLOCKED_BY_HOOK = "Compaction blocked by PreCompact hook";
/** Komunikat błędu zgłaszany, gdy odpowiedź modelu nie zawiera bloku `<summary>`. */
const NO_SUMMARY_BLOCK = "Failed to generate conversation summary - the model's reply has no <summary> block";
/** Komunikat błędu zgłaszany, gdy odpowiedź modelu nie zawiera poprawnej treści tekstowej. */
const NO_SUMMARY_TEXT = "Failed to generate conversation summary - response did not contain valid text content";
/** Komunikat błędu zgłaszany, gdy liczba wiadomości jest zbyt mała do kompakcji. */
const NOT_ENOUGH_MESSAGES = "Not enough messages to compact.";
/** To treść powiadomienia o przekroczeniu długości promptu. */
const PROMPT_TOO_LONG_NOTICE = "Prompt is too long";

export {
  BLOCKED_BY_HOOK,
  CONTINUATION_LEAD,
  CONVERSATION_TOO_LONG,
  KEPT_MESSAGES_NOTE,
  NO_SUMMARY_BLOCK,
  NO_SUMMARY_TEXT,
  NOT_ENOUGH_MESSAGES,
  PROMPT_TOO_LONG_NOTICE,
  TRUNCATION_MARKER,
  formatSummary,
  hasSummaryBlock,
  partialSummaryPrompt,
  summaryMessageText,
  summaryPrompt,
  toolsUsedBlock,
};

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
export type { PartialDirection, SummaryNotes };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
