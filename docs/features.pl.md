[← Danaco Code CLI](../README.pl.md) · [English](features.md)

# Funkcje

## Sesje

| Co chcesz zrobić | Polecenie |
|---|---|
| wrócić do ostatniej sesji | `danaco -c` |
| wybrać sesję | `danaco -r [id]` |
| rozgałęzić sesję w nową | `--fork-session` |
| cofnąć się do wcześniejszego momentu | `/rewind` |
| skrócić długą historię | `/compact` |

## Praca w tle

`danaco --bg "wiadomość"` uruchamia sesję w tle. Zarządzają nią `danaco bg list`, `logs`, `attach` i `stop`. Większe zadanie dzielą między siebie podagenci i zespoły agentów.

## Gdzie działa praca

| Miejsce | Jak |
|---|---|
| Ten komputer | domyślnie |
| Host z Linuksem przez SSH | `danaco --ssh build-host` |
| Danaco Environments w chmurze | `danaco --cloud "zadanie"` |
| Ten komputer sterowany z telefonu | `danaco remote-control` |

## Rozszerzenia

| | |
|---|---|
| **Serwery MCP** | narzędzia z innych programów i usług |
| **Hooki** | Twoje polecenia przy zdarzeniach sesji |
| **Pluginy** | polecenia, agenci, skille, hooki i serwery MCP w jednym pakiecie |
| **Skille** | instrukcje, które agent wczytuje, gdy zadanie ich wymaga |

## Przeglądy zmian

`danaco critique` ocenia zestaw zmian, `danaco ultrareview` zleca ocenę kilku agentom, a `--from-pr` otwiera sesję z kontekstem pull requesta.

Pełny opis: [code.danaco-group.pl/pl/product/features](https://code.danaco-group.pl/pl/product/features/)
