// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/rules.
//
// Odpowiedzialność: moduł stanowi punkt zbiorczy reguł blokad trybu pracy — ponownie udostępnia
// publiczne symbole modułów rozbioru poleceń, rozpoznawania zapisu, reguł powłoki i reguł plikowych
// oraz wspólne funkcje pomocnicze warstwy reguł.
//
// Zależności: moduły work-mode rules-parse, rules-writes, rules-shell, rules-files i rules-deps.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

export * from "./rules-parse.ts";
export * from "./rules-writes.ts";
export * from "./rules-shell.ts";
export * from "./rules-files.ts";
export { msg, route, field, textOf } from "./rules-deps.ts";
export type { RulesDeps } from "./rules-deps.ts";

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
