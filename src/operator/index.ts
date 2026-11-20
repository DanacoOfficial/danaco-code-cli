// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
/**
 * Moduł: operator — publiczne API funkcji Operatora.
 *
 * Odpowiedzialność: moduł ponownie eksportuje publiczne symbole sektora Operatora: pliki asystentów,
 * blokadę końca tury, host, klientów modelu oraz sesje Operatora.
 *
 * Zależności: moduł agreguje eksporty modułów `assistant-files`, `debug-lock`, `host`, `models` i
 * `session`.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

export { ASSISTANT_FILES, unpackAssistantFiles } from "./assistant-files.ts";
export { runLockedLoop } from "./debug-lock.ts";
export type { LockedOptions, LockedResult } from "./debug-lock.ts";
export { operatorHost } from "./host.ts";
export type { OperatorHost, OperatorToolEffect } from "./host.ts";
export { assistantModel, sessionModel, wireParams } from "./models.ts";
export { OPERATOR_TOOLS, OperatorSession, OperatorSessions, operatorSessions } from "./session.ts";
export type { Connections, OperatorEvent, OperatorListener } from "./session.ts";
export { MainStream, attestOperatorChannel, isAttested, requireAttested } from "./signals.ts";
export type { LoopPort, LoopSignal, MessageOrigin, MessageSource, ModelPort, OperatorAttestation, OperatorChannel, SideEffects, SignalSource } from "./signals.ts";

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
