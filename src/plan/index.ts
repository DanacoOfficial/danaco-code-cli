// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: publiczny punkt wejścia sektora planu.
// Odpowiedzialność: moduł gromadzi i ponownie udostępnia publiczne symbole składowych sektora
// planu, obejmujące konfigurację grupy zmiennych, czyste przejścia trybu planu, magazyn stanu
// planu oraz zapis i odczyt dokumentu planu, tworząc jedną stabilną powierzchnię importu dla
// pozostałych sektorów produktu.
// Zależności: moduł ponownie eksportuje symbole modułów keys, transitions, plan-store oraz
// plan-file tego sektora i nie wprowadza własnej logiki.

export * from "./keys.ts";
export * from "./transitions.ts";
export * from "./plan-store.ts";
export * from "./plan-file.ts";

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
