// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: gateway/index (sektor bramy Danaco Code).
// Odpowiedzialność: moduł pełni funkcję punktu agregującego sektora bramy i reeksportuje
//   publiczne symbole poszczególnych modułów składowych, aby warstwa wywołująca odwoływała się
//   do jednego, stabilnego miejsca importu zamiast do pojedynczych plików implementacji.
// Zależności: moduły składowe sektora bramy wymienione w instrukcjach reeksportu poniżej.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

export * from "./remote-gateway.ts";
export * from "./user-session.ts";

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
