// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł audytu ogona. Odpowiada za policzenie tokenów wysyłanych po ostatnim
// znaczniku i przypisanie powodu według rankingu pierwowzoru: od ogona bez znaczenia
// po ogon bez usprawiedliwienia.

import type { ContentBlockParam } from "../sdk/types.ts";
import { isStampableEntry } from "./placement.ts";
import type { TranscriptEntry } from "./placement.ts";

// --- Ranking powodów i parametry audytu ---
/** Ranking powodów ogona od nieistotnego do nieusprawiedliwionego; wyższy wygrywa. */
const TAIL_REASON_RANK = {
  none: 0,
  sent_once_text: 1,
  request_scoped_user: 2,
  unstampable_tail: 3,
  experimental_betas_disabled: 4,
  proxy_demoted: 5,
  fork_tail_skip_cache_write: 6,
  no_message_markers: 7,
  caching_off: 8,
  sent_once_oversized: 9,
  sent_once_mislabeled: 10,
  unexcused: 11,
} as const;

/** Nazwa powodu ogona z rankingu. */
type TailReason = keyof typeof TAIL_REASON_RANK;

/**
 * Okoliczności usprawiedliwiające ogon: degradacja proxy, wyłączone bety, symulacja, brak
 * znaczników.
 */
interface TailTerms {
  proxyDemoted: boolean;
  experimentalBetasDisabled: boolean;
  simulateProxyUsage: boolean;
  skipMessageCacheMarkers: boolean;
}

/** Wejście audytu: wpisy, pierwszy indeks ogona, flagi cache i estymator tokenów. */
interface TailAuditInput {
  entries: readonly TranscriptEntry[];
  firstTailIndex: number;
  cachingOn: boolean;
  skipCacheWrite: boolean;
  canMarkApiSystem: boolean;
  terms: TailTerms;
  whitespaceUnstampable: boolean;
  oversizedTokens: number;
  estimate: (text: string) => number;
}

/** Wynik audytu: powód, liczba wiadomości po znaczniku i szacunki tokenów. */
interface TailAudit {
  reason: TailReason;
  messagesAfterMarker: number;
  resentTailTokensEst: number;
  sentOnceTailTokensEst: number;
  unexcusedTailTokensEst: number;
}

// --- Szacowanie tokenów treści ---
/** Szacuje tokeny treści: napis albo suma bloków tekstowych; białe znaki liczą się jako zero. */
function contentTokens(content: string | ContentBlockParam[], estimate: (text: string) => number): number {
  if (typeof content === "string") return content.trim() === "" ? 0 : estimate(content);
  let total = 0;
  for (const block of content) if (block.type === "text") total += block.text.trim() === "" ? 0 : estimate(block.text);
  return total;
}

// --- Audyt ogona po ostatnim znaczniku ---
/**
 * Port T9r: liczy tokeny ponownie wysyłane, jednorazowe i nieusprawiedliwione po ostatnim znaczniku
 * i przypisuje najwyższy powód z rankingu; pominięty zapis wymusza powód rozwidlenia.
 */
function auditTail(input: TailAuditInput): TailAudit {
  const entries = input.entries;
  const last = entries.length - 1;
  if (!input.cachingOn)
    return {
      reason: input.terms.skipMessageCacheMarkers ? "no_message_markers" : "caching_off",
      messagesAfterMarker: entries.length,
      resentTailTokensEst: 0,
      sentOnceTailTokensEst: 0,
      unexcusedTailTokensEst: 0,
    };
  const forced: TailReason | undefined = input.skipCacheWrite ? "fork_tail_skip_cache_write" : undefined;
  const tailExcuse: TailReason = input.terms.proxyDemoted
    ? "proxy_demoted"
    : input.terms.experimentalBetasDisabled || input.terms.simulateProxyUsage
      ? "experimental_betas_disabled"
      : "unexcused";
  const lastAssistant = entries.findLastIndex((entry, index) => index >= input.firstTailIndex && entry.type === "assistant");
  let resent = 0;
  let sentOnce = 0;
  let unexcused = 0;
  let sawEphemeralUser = false;
  let reason: TailReason = "none";
  const raise = (next: TailReason): void => {
    if (TAIL_REASON_RANK[next] > TAIL_REASON_RANK[reason]) reason = next;
  };
  const account = (tokens: number, next: TailReason): void => {
    if (tokens === 0) return;
    if (next === "unexcused" || next === "sent_once_oversized" || next === "sent_once_mislabeled") unexcused += tokens;
    raise(next);
  };
  const accountSentOnce = (tokens: number, mislabeled: boolean): void => {
    sentOnce += tokens;
    account(tokens, forced ?? (mislabeled ? "sent_once_mislabeled" : tokens > input.oversizedTokens ? "sent_once_oversized" : "sent_once_text"));
  };
  const previous = entries[input.firstTailIndex - 1];
  if (previous?.type === "api_system" && previous.ephemeralSuffix !== undefined) accountSentOnce(contentTokens(previous.ephemeralSuffix, input.estimate), false);
  for (let index = input.firstTailIndex; index <= last; index++) {
    const entry = entries[index]!;
    if (entry.type === "api_system") {
      const text = typeof entry.message.content === "string" ? entry.message.content : "";
      accountSentOnce(contentTokens(entry.ephemeral === true ? text : (entry.ephemeralSuffix ?? ""), input.estimate), false);
      if (entry.ephemeral === true) continue;
      const tokens = contentTokens(text, input.estimate);
      resent += tokens;
      account(tokens, forced ?? (index < lastAssistant ? "unstampable_tail" : sawEphemeralUser ? "request_scoped_user" : index === last && !input.canMarkApiSystem ? tailExcuse : "unexcused"));
      continue;
    }
    if (entry.type === "user" && entry.ephemeral === true) {
      sentOnce += contentTokens(entry.message.content, input.estimate);
      sawEphemeralUser = true;
      raise("request_scoped_user");
      continue;
    }
    const tokens = contentTokens(entry.message.content, input.estimate);
    resent += tokens;
    account(tokens, forced ?? (entry.type === "assistant" && !isStampableEntry(entry, input.whitespaceUnstampable) ? "unstampable_tail" : "unexcused"));
  }
  return {
    reason: forced ?? reason,
    messagesAfterMarker: last - input.firstTailIndex + 1,
    resentTailTokensEst: resent,
    sentOnceTailTokensEst: sentOnce,
    unexcusedTailTokensEst: unexcused,
  };
}

export { TAIL_REASON_RANK, auditTail, contentTokens };
export type { TailAudit, TailAuditInput, TailReason, TailTerms };
