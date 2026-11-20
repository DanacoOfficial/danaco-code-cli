// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: index (sektor auth Danaco Code).
// Odpowiedzialność: moduł stanowi publiczny punkt wejścia sektora uwierzytelniania i udostępnia
//   na zewnątrz zbiorczo symbole modułów poświadczeń, maskowania sekretów, magazynu poświadczeń,
//   adresów punktów końcowych OAuth, mechanizmu PKCE, klasyfikacji unieważnień, klienta OAuth,
//   dostawców tokenu, poświadczenia sesji bramy, wyboru źródła uwierzytelnienia oraz poświadczenia
//   użytkownika Danaco wobec bramy zdalnej.
// Zależności: moduły składowe sektora auth wymienione w instrukcjach ponownego eksportu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

export * from "./credentials.ts";
export * from "./redact.ts";
export * from "./store.ts";
export * from "./endpoints.ts";
export * from "./pkce.ts";
export * from "./revocation.ts";
export * from "./oauth.ts";
export * from "./token-provider.ts";
export * from "./gateway-session.ts";
export * from "./sources.ts";
export * from "./user-credential.ts";
export * from "./access-key-command.ts";

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
