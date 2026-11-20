// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: publiczny interfejs sektora hooków (sektor hooków Danaco Code).
// Odpowiedzialność: moduł zbiera i udostępnia na zewnątrz publiczny interfejs sektora hooków,
//   reeksportując zdarzenia, punkty rozszerzenia, kontrakty, rejestr, dyspozytor, klucze
//   konfiguracji oraz wszystkie moduły warstwy Danaco.
// Zależności: moduły sektora hooków i warstwy Danaco wskazane w reeksportach.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

export * from "./events.ts";
export * from "./sites.ts";
export * from "./types.ts";
export * from "./registry.ts";
export * from "./dispatcher.ts";
export * from "./keys.ts";
export * from "./danaco/catalog.ts";
export * from "./danaco/resolution.ts";
export * from "./danaco/handlers/index.ts";
export * from "./danaco/python-format.ts";
export * from "./danaco/python-path.ts";
export * from "./danaco/python-regex.ts";
export * from "./danaco/messages.ts";
export * from "./danaco/messages-source.ts";
export * from "./danaco/state.ts";
export * from "./danaco/control-base.ts";
export * from "./danaco/hook-run.ts";
export * from "./danaco/adapter.ts";
export * from "./danaco/program-ports.ts";
export * from "./danaco/skipped.ts";
export * from "./danaco/access/secrets-hook.ts";
export * from "./danaco/access/permission-approval.ts";
export * from "./danaco/session/directory-change.ts";
export * from "./danaco/session/language-hook.ts";
export * from "./danaco/quality/single-test.ts";
export * from "./danaco/shell-words.ts";
export * from "./danaco/quality/code-defects/types.ts";
export * from "./danaco/quality/code-defects/keys.ts";
export * from "./danaco/quality/code-defects/comments.ts";
export * from "./danaco/quality/code-defects/detect.ts";
export * from "./danaco/quality/code-defects/extract.ts";
export * from "./danaco/quality/code-defects/classifier.ts";
export * from "./danaco/quality/code-defects/settings.ts";
export * from "./danaco/quality/code-defects/polish.ts";
export * from "./danaco/quality/code-defects/messages-source.ts";

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
