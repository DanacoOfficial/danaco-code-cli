// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Poświadczenie nadawcy wiadomości w procesie agenta w tle: nadawcę ustala hook po kluczu kanału, a nie treść wiadomości. Port subagent_channel.py.

import { timingSafeEqual } from "node:crypto";
import { defineGroup, readGroup } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import { pyStr, pyTruthy } from "../gate/python.ts";
import { pythonStrip } from "../python-format.ts";
import type { MessageValues } from "../python-format.ts";
import { pythonRegex } from "../python-regex.ts";

const SUBAGENT = defineGroup("SUBAGENT", { CHANNEL_KEY: { kind: "optional" } });
const PARENT = defineGroup("PARENT", { SESSION: { kind: "optional" } });

const SENDER_MAIN = "Danaco Agent";
const SENDER_OFFICIAL = "Danaco Official";
const KIND_MAIN = "main";
const KIND_OFFICIAL = "official";
const KIND_START = "start";
const KIND_INVALID = "invalid";
const KIND_NONE = "none";

/** Nagłówek stoi w pierwszym wierszu wiadomości; błędny klucz nie daje poświadczenia, ale nagłówek nadal się rozpoznaje. */
const HEADER = pythonRegex(
  "\\A\\s*\\[(?P<sender>Danaco Agent|Danaco Official) \\| sesja (?P<session>[^|\\]\\n]+) \\| " +
    "wiadomość (?P<number>\\d+) \\| klucz (?P<key>[^|\\]\\s]*)\\]",
);

type Header = Record<string, string>;
type Route = (key: string, params?: MessageValues) => string;

interface ChannelDeps {
  readonly env: EnvSource;
  readonly route: Route;
}

function channelKey(env: EnvSource): string {
  return pythonStrip(readGroup(SUBAGENT, env).CHANNEL_KEY ?? "");
}

/** Sesja nadrzędna pochodzi ze zmiennej procesu, a bez niej z nagłówka wiadomości. */
function parentSession(env: EnvSource, header?: Header | null): string {
  const fromEnvironment = pythonStrip(readGroup(PARENT, env).SESSION ?? "");
  if (fromEnvironment) return fromEnvironment;
  const session = header?.["session"];
  return pythonStrip(pyTruthy(session) ? pyStr(session) : "");
}

function parseHeader(prompt: string | null | undefined): Header | null {
  const found = HEADER.exec(prompt ? String(prompt) : "");
  return found?.groups ? { ...found.groups } : null;
}

function keyMatches(env: EnvSource, given: string): boolean {
  const expected = Buffer.from(channelKey(env), "utf8");
  const candidate = Buffer.from(given ? String(given) : "", "utf8");
  return expected.length > 0 && candidate.length > 0 && expected.length === candidate.length && timingSafeEqual(expected, candidate);
}

/** Rodzaj bieżącej wiadomości (`main`, `official` po zgodnym kluczu; `invalid` po błędnym; `start` dla pierwszej bez nagłówka; inaczej `none`) i jej nagłówek. */
function judge(env: EnvSource, prompt: string | null | undefined, firstPrompt: boolean): [string, Header | null] {
  const header = parseHeader(prompt);
  if (header === null) return [firstPrompt ? KIND_START : KIND_NONE, null];
  if (!keyMatches(env, header["key"] as string)) return [KIND_INVALID, header];
  return [header["sender"] === SENDER_MAIN ? KIND_MAIN : KIND_OFFICIAL, header];
}

/** Stały blok hierarchii na początek kontekstu procesu agenta w tle (`SessionStart`). */
function hierarchyText(deps: ChannelDeps, account: string): string {
  const values: MessageValues = { session: parentSession(deps.env) || "?", account: account || "?", channel_key: channelKey(deps.env) || "?" };
  return ["work_mode.role.subagent_hierarchy", "work_mode.role.subagent_hierarchy_origin", "work_mode.role.subagent_hierarchy_data"]
    .map((key) => deps.route(key, values))
    .join("\n\n");
}

/** Poświadczenie nadawcy bieżącej wiadomości; pusty napis, gdy nadawca nie jest poświadczony. */
function attestationText(deps: ChannelDeps, kind: string, account: string, header?: Header | null): string {
  const values: MessageValues = { session: parentSession(deps.env, header) || "?", account: account || "?" };
  if (kind === KIND_MAIN || kind === KIND_START) return deps.route("work_mode.role.subagent_sender_main", values);
  if (kind === KIND_OFFICIAL) return deps.route("work_mode.role.subagent_sender_official", values);
  return "";
}

export {
  SUBAGENT,
  PARENT,
  SENDER_MAIN,
  SENDER_OFFICIAL,
  KIND_MAIN,
  KIND_OFFICIAL,
  KIND_START,
  KIND_INVALID,
  KIND_NONE,
  channelKey,
  parentSession,
  parseHeader,
  keyMatches,
  judge,
  hierarchyText,
  attestationText,
};
export type { ChannelDeps, Header, Route };
