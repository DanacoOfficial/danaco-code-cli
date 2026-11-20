// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
/**
 * Moduł: memory — publiczny interfejs sektora pamięci produktu.
 *
 * Odpowiedzialność: moduł agreguje i ponownie eksportuje publiczne symbole składowych sektora
 * pamięci, to jest klucze konfiguracji, obsługę plików instrukcji projektu, pliki instrukcji
 * zagnieżdżone, plik pamięci tematycznej, magazyn stanu pamięci oraz wyszukiwanie pełnotekstowe,
 * udostępniając je jako jeden punkt importu dla pozostałych części produktu.
 *
 * Zależności: moduł ponownie eksportuje symbole modułów `keys`, `instructions`, `nested`,
 * `memory-file`, `memory-store` oraz `search` tego sektora.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

export * from "./keys.ts";
export * from "./instructions.ts";
export * from "./nested.ts";
export * from "./memory-file.ts";
export * from "./memory-store.ts";
export * from "./search.ts";

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
