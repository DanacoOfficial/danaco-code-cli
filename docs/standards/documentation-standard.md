<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/standards/documentation-standard.md -->
<!-- Responsibility:   Documents documentation-standard.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

<!--
Dokument:         Danaco Code — standard dokumentacji produkcyjnej
Odpowiedzialność: Dokument określa obowiązujący rubryk jakości komentarzy, opisów i dokumentacji w produkcie Danaco Code, w tym układ nagłówka i stopki, rejestr formalny oraz kryteria egzekwowania.
Zależności:       Walidatory dyscypliny style_guard.py oraz naming_guard.py; plik wzorcowy file-template.ts.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Danaco Code — standard dokumentacji produkcyjnej

Dokument jest obowiązującym rubrykiem jakości dla każdego komentarza, opisu i bloku
dokumentacji w produkcie Danaco Code. Obowiązuje autorów i recenzentów (w tym bramę jakości
przez model). Zasada nadrzędna: **każdy tekst w kodzie jest tekstem produktu, w 100% formalnym;
objętość jest dowolna, ale niska jakość formalna jest naruszeniem niezależnie od długości.**

## 0. Wzorzec odniesienia

Poziomem docelowym jest dokumentacja poprzedniej generacji Code CLI: profesjonalna, bezosobowa
i neutralna od pierwszego do ostatniego pliku, bez jednego zdania odnoszącego się do środowiska
budowy, do decyzji prowadzącego prace, do przebiegu pracy ani do języka roboczego. Każdy opis
jest tekstem produktu dla odbiorcy zewnętrznego. Przegląd naprawczy i brama jakości przez model
kalibrują się do tego poziomu: jeżeli zdanie nie mogłoby stać w dokumentacji dojrzałego produktu
dostarczanego klientowi, nie wchodzi do kodu ani do dokumentacji.

## 1. Blok nagłówkowy (każdy plik kodu)

Formalny blok na początku pliku zawiera: nazwę modułu, jego odpowiedzialność (pełnym zdaniem),
zależności, autora (`Danaco Official — Danaco Agent`), wersję i licencję. Moduł identyfikuje się
nazwą, nie ścieżką systemu plików (ścieżka łamałaby niezależność od hosta).

## 2. Blok stopki (każdy plik kodu)

Formalny blok na końcu pliku zawiera: notę copyright, klauzulę licencji własnościowej, kontakt
wsparcia oraz znacznik końca pliku.

## 3. Dokumentacja symbolu (każdy publiczny symbol)

Każdy publiczny moduł, klasa, funkcja i istotna sekcja otrzymuje opis: cel, parametry, wartość
zwracaną, warunki błędu oraz efekty uboczne. Opis jest pełnym zdaniem w rejestrze formalnym,
nie wyliczeniem słów kluczowych.

## 4. Rejestr formalny (bezwzględnie)

- Pełne zdania z podmiotem i orzeczeniem; terminologia inżynierska; język polski z pełną
  diakrytyką; identyfikatory kodu po angielsku.
- Zakazane: skróty robocze, równoważniki zdań, ton potoczny, dygresje, historie decyzji,
  emotikony, wielokrotne znaki interpunkcyjne, metafory oraz markery robocze i potoczne z indeksu
  walidatora `style_guard.py` (wtrącenia rozmowne, znaczniki zadań oczekujących, określenia
  niepewności i tymczasowości).
- Zakazane w kodzie produkcyjnym: zakomentowany kod oraz logi diagnostyczne (`print`,
  `console.log`, `fmt.Println`).
- **Zakaz konkretów środowiska wewnętrznego.** W kodzie i w dokumentacji trafiającej z produktem
  do klienta nie wolno umieszczać treści związanych z konkretnym środowiskiem, w którym agent
  pracował: ścieżek bezwzględnych infrastruktury (katalogów głównych serwerów Danaco), nazw hostów,
  identyfikatorów sesji, dat wykonania prac, nazw kont oraz opisów czynności wykonanych „w tym
  środowisku". Treść opisuje produkt ogólnie, niezależnie od maszyny uruchomienia; odwołania są
  neutralne — nazwa modułu, zmienna konfiguracji `DANACO_*`, ścieżka względna produktu lub katalog
  rozwiązywany w czasie uruchomienia. Dokumentacja opisuje produkt, nie przebieg pracy nad nim.
  Dwa osobne światy: konkrety środowiska i przebiegu prac agent zapisuje w notatkach roboczych
  sesji (katalog roboczy sesji); do kodu, komentarzy i dokumentacji produktu nie trafiają nigdy.

## 5. Przykłady rejestru

Naruszenie (tekst roboczy, odrzucany):

```
// tmp fix, powinno dzialac, robi sciezki per os
```

Standard (dokumentacja produkcyjna):

```
/**
 * Rozwiązuje katalog konfiguracji użytkownika właściwy dla bieżącego systemu operacyjnego.
 * Na systemie Linux stosuje zmienną XDG_CONFIG_HOME, a w razie jej braku katalog domowy;
 * na systemie Windows stosuje katalog wskazany zmienną APPDATA.
 *
 * @param env Mapa zmiennych środowiskowych, z której odczytywane są ścieżki bazowe.
 * @returns Bezwzględna ścieżka katalogu konfiguracji produktu.
 * @throws Error, gdy żadna ze zmiennych bazowych nie jest ustawiona.
 */
```

## 6. Egzekwowanie

1. **Maszynowy backstop:** walidatory dyscypliny (`style_guard.py`, `naming_guard.py`) blokują
   ton nieformalny, zakazane terminy, wymyślone kody, zakomentowany kod i logi. Progi objętości
   dopuszczają pełną dokumentację (limit komentarza 6000 znaków, udział do 95%).
2. **Brama jakości przez model:** w każdej fali implementacyjnej recenzent-model ocenia komentarze
   i dokumentację każdego zmienionego pliku wobec tego rubryka i odrzuca tekst poniżej standardu.
3. **Przegląd naprawczy:** istniejące pliki są doprowadzane do standardu osobnym przeglądem,
   bez zmiany logiki.

## 7. Kryterium zakończenia

Plik jest zgodny, gdy ma formalny nagłówek i stopkę, każdy publiczny symbol ma pełną dokumentację,
a cały tekst spełnia rejestr formalny z sekcji 4. Deklaracja zgodności nie jest kryterium;
rozstrzyga ocena wobec rubryka.

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
