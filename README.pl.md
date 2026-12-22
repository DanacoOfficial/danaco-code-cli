<p align="right"><a href="README.md">English</a> · <b>Polski</b></p>

<a href="https://code.danaco-group.pl/pl/"><img src="gallery/showcase/hero.webp" alt="Danaco Code CLI: zrozum, zaplanuj, wykonaj, sprawdź" width="100%"></a>

<p align="center">
  <a href="https://code.danaco-group.pl/pl/"><b>Strona</b></a> ·
  <a href="https://code.danaco-group.pl/docs/"><b>Dokumentacja</b></a> ·
  <a href="docs/features.pl.md"><b>Funkcje</b></a> ·
  <a href="docs/security.pl.md"><b>Bezpieczeństwo</b></a>
</p>

Danaco Code CLI to agent programistyczny dla Linuksa i Windows. Startuje w katalogu projektu, czyta pliki, proponuje plan, wykonuje pracę w granicach ustawionych uprawnień i mówi, co zmienił.

## Zleć zadanie

```sh
cd ~/app
danaco "dodaj walidację danych do formularza rejestracji i uruchom testy"
```

## Cztery kroki każdego zadania

<img src="gallery/showcase/four-steps.webp" alt="Zrozum, zaplanuj, wykonaj, sprawdź" width="100%">

Znak Code CLI ma cztery pasy, po jednym na każdy krok. Kolejność kroków jest zawsze taka sama.

## W terminalu

<img src="gallery/motion/terminal.webp" alt="danaco --version i danaco --help w wersji 0.1.0" width="100%">

Program mówi po polsku i po angielsku.

## Wystarczy jedno polecenie

<img src="gallery/showcase/commands.webp" alt="Polecenia do sesji, pracy w tle, innych maszyn, narzędzi, przeglądów i aktualizacji" width="100%">

[Wszystkie funkcje](docs/features.pl.md)

## Granice ustalasz Ty

| Tryb | Co robi agent |
|---|---|
| `default` | pyta przed zmianą |
| `plan` | tylko planuje i niczego nie zmienia |
| `acceptEdits` | zmienia pliki bez pytania |
| `dontAsk` | trzyma się reguł, a resztę odrzuca |
| `auto` | trzyma się reguł i trybu automatycznego |
| `bypassPermissions` | o nic nie pyta; tylko dla zaufanych katalogów |

[Więcej o bezpieczeństwie](docs/security.pl.md)

## Terminal i pulpit

Aplikacja Danaco Code na pulpit działa na tym samym silniku. W jednym oknie są sesje, rozmowa, pliki, edytor, terminal, panel Git i przeglądarka. [Przeczytaj o aplikacji na pulpit](https://code.danaco-group.pl/pl/product/desktop-app/)

## Cały produkt w sieci

<a href="https://code.danaco-group.pl/pl/"><img src="gallery/motion/website.webp" alt="Przewijana strona code.danaco-group.pl" width="100%"></a>

## Warto wiedzieć

- Wersja 0.1.0 to wczesne wydanie, przed wersją stabilną.
- Agent korzysta z modeli Danaco Agent przez bramę Danaco i wymaga konta Danaco.
- Linux x64 i arm64, Windows x64.

## Kontakt

| | |
|---|---|
| **Licencje, pokazy** | [support@danaco-group.pl](mailto:support@danaco-group.pl) |
| **Pytania i pomysły** | [Dyskusje](https://github.com/DanacoOfficial/danaco-code-cli/discussions) |
| **Zgłoszenia bezpieczeństwa** | [Polityka bezpieczeństwa](SECURITY.md) |

## Licencja

Copyright © 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone. Kod źródłowy jest prywatny. Zobacz [LICENSE](LICENSE).
