// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: view/index (sektor view Danaco Code).
// Odpowiedzialność: moduł gromadzi i ponownie eksportuje publiczny interfejs sektora
//   widoku, udostępniając w jednym punkcie kontrakt modelu widoku, konstruktory węzłów
//   oraz operacje na poprawkach strumienia widoku. Dzięki temu konsumenci sektora
//   korzystają ze stabilnej powierzchni importu niezależnej od wewnętrznego podziału na
//   moduły składowe.
// Zależności: moduły `view-model`, `builders` oraz `patch` tego samego sektora.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

export * from "./view-model.ts";
export * from "./builders.ts";
export * from "./patch.ts";

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
