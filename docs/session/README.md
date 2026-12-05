<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/session/README.md -->
<!-- Responsibility:   Documents README.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

<!--
Dokument:         Sesja Code CLI (src/session) — transkrypt, wznowienie i polecenia sesji
Odpowiedzialność: Dokument opisuje moduł sesji Code CLI: zapis transkryptu, wznowienie sesji, katalog sesji oraz polecenia sesji.
Zależności:       Moduł src/session oraz moduły src/launcher i src/commands.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Sesja Code CLI (`src/session`) — transkrypt, wznowienie i polecenia sesji

Podsystem sesji zapisuje rozmowę w katalogu sesji, wznawia ją, rozwidla, czyści i przewija w trybie
terminala, wydruku i usługi. Jedynym zapisem rozmowy jest transkrypt `transcript.jsonl` dopisywany
wpisami z łańcuchem `uuid`/`parentUuid`; tożsamość sesji i historię tur prowadzi jądro sesji na
dzienniku `events.jsonl`. `$ROOT` oznacza wartość `DANACO_CODE_CLI_ENGINE_SESSIONS_ROOT` albo podkatalog
`sessions` katalogu danych produktu właściwego dla systemu operacyjnego (`$XDG_DATA_HOME/danaco-code`
albo `$HOME/.local/share/danaco-code` w Linuksie, `~/Library/Application Support/danaco-code` w macOS,
`%APPDATA%\danaco-code` w Windows). Gdy istnieje wyłącznie katalog `$HOME/.danaco/sessions` z
wcześniejszego układu, pozostaje używany.

## Moduły

| Plik | Rola |
|---|---|
| `src/session/types.ts` | `SessionLaunch` (`new`, `resume`), wpisy transkryptu, `LoadedTranscript`, porty obrazów i blokady, `SessionStore` |
| `src/session/store.ts` | `openSessionStore`: jedyne miejsce tworzenia tożsamości sesji (nowa, po `/clear`, wznowiona, rozwidlona, bez zapisu); kopie łańcucha przy rozwidleniu; kompakcja pliku po granicy kompakcji |
| `src/session/entries.ts` | `TranscriptChain`: wpis rozmowy z `parentUuid` równym liściowi, metadane, granica kompakcji, przestawienie liścia |
| `src/engine/transcript.ts` | `TranscriptRecorder`: zapis historii pętli, odpowiedzi z `requestId`, wyniki narzędzi zaraz po wykonaniu, końce tur, kompakcja |
| `src/session/transcript-writer.ts` | dopisywanie wierszy z prawami 0600, domknięcie wiersza urwanego, utworzenie pliku przez plik tymczasowy |
| `src/session/transcript-reader.ts` | odczyt, liść, łańcuch z rodzicem zastępczym, wiadomości i tury, strażnik `--resume-drops-turn` |
| `src/session/transcript-compact.ts` | przepisanie pliku od 5 242 880 B po ostatniej granicy kompakcji |
| `src/session/migrate.ts` | migracja `history.json` w wersji 1 i 2 |
| `src/session/kernel.ts` | jądro sesji: nowa sesja, wznowienie, rozwidlenie, `/clear`, tury `history.*`, odcięcie tur |
| `src/session/images.ts` | obrazy jądra sesji w `$ROOT/<id>/images` i jądro potomne z obrazu rodzica |
| `src/session/lock.ts` | blokada `session.lock`: ten sam `machineId` i nieistniejący proces oznaczają blokadę martwą, którą wolno przejąć; inny `machineId` jest oceniany według wieku blokady (24 godziny) |
| `src/session/machine-id.ts` | stabilny identyfikator komputera niezależny od nazwy hosta |
| `src/session/launch.ts`, `locate.ts` | flagi sesji na `SessionLaunch`, wybór sesji dla `--continue` i `/resume` |
| `src/session/resume.ts` | klasyfikacja przerwanej tury, wyniki zastępcze, wycofanie zgód, kontynuacja, model sesji |
| `src/session/rewind.ts` | `/rewind`, `rewind_conversation`, `rewind_files` przez `SessionRewind` i `SessionCheckpoint` |
| `src/session/switch.ts` | `/resume`, `/fork`, `/branch`: wykaz sesji, wybór i przejście |
| `src/session/git.ts` | gałąź repozytorium z pliku `HEAD` dla pola `gitBranch` |

## Pliki sesji

| Ścieżka | Tryb | Format | Rola |
|---|---|---|---|
| `$ROOT/<id>` | 0700 | katalog albo dowiązanie do `DANACO_CODE_CLI_ENGINE_SESSION_DIR` | katalog sesji |
| `$ROOT/<id>/transcript.jsonl` | 0600 | JSONL, UTF-8, separator `\n` | transkrypt |
| `$ROOT/<id>/events.jsonl` | 0600 | JSONL, obiekt `EnvelopedEvent` w wierszu | dziennik jądra sesji i zużycia |
| `$ROOT/<id>/history.json` | 0600 | JSON, wersja 1 albo 2 | zapis sprzed transkryptu JSONL, czytany wyłącznie przy migracji |
| `$ROOT/<id>/images/<hash>.json` | 0600 | JSON | bloby i obrazy jądra sesji |
| `$ROOT/<id>/session.lock` | 0600 | `{"pid", "startedAt", "hostname", "sessionId", "machineId"}` | blokada procesu otwierającego sesję; `hostname` jest polem informacyjnym, a rekord bez `machineId` (starszy format) jest nadal czytany |

Dziennik `events.jsonl` przy pierwszym dostępie procesu dostaje prawa 0600 (także plik zapisany przez
wcześniejszą wersję), a pierwszy zapis procesu zamyka wiersz urwany przez przerwany zapis, aby nowe
zdarzenie nie skleiło się z jego resztą.

## Zmienne

| Nazwa | Typ | Domyślnie | Skutek |
|---|---|---|---|
| `DANACO_CODE_CLI_ENGINE_TRANSCRIPT_FILE` | string | `transcript.jsonl` | nazwa transkryptu; wartość bez `.jsonl` albo ze znakiem `/` daje wartość domyślną |
| `DANACO_CODE_CLI_ENGINE_SESSIONS_ROOT` | string | `<katalog danych produktu>/sessions` | katalog `$ROOT` |
| `DANACO_CODE_CLI_MACHINE_ID` | string, 8–128 znaków `A-Za-z0-9._-` | plik `machine-id` w katalogu danych produktu, tworzony przy pierwszym użyciu | identyfikator komputera zapisywany w blokadzie sesji |
| `DANACO_CODE_CLI_ENGINE_SESSION_DIR` | string | brak | katalog danych nowej sesji; `$ROOT/<id>` jest dowiązaniem; pomijany przy wznowieniu, rozwidleniu i `/clear` |
| `DANACO_CODE_CLI_ENGINE_RESUME_PROMPT` | string | `Continue from where you left off.` | treść kontynuacji przerwanej tury |
| `DANACO_CODE_CLI_ENGINE_RESUME_INTERRUPTED_TURN` | boolean | `false` | `true`: tura kontynuacji rusza od razu po wznowieniu, jak flaga `--reply-on-resume` |
| `DANACO_CODE_CLI_ENGINE_RESUME_INTERRUPTED_TURN_MAX_AGE_MS` | string | `0` | `0` bez limitu; liczba dodatnia: limit wieku ogona w ms; wartość ujemna albo nieliczbowa: 3 600 000 |
| `DANACO_CODE_CLI_ENGINE_REWIND_REQUEST_MAX_AGE_MS` | number | `1800000` | żądanie `rewind_conversation` starsze niż limit dostaje `reason: "expired"`; `0` wyłącza limit |
| `DANACO_CODE_CLI_SNAPSHOT_EVERY_N_TURNS` | number | `10` | co tyle tur obraz jądra sesji; `0` wyłącza obrazy okresowe |
| `DANACO_CODE_CLI_SNAPSHOT_INCREMENTAL` | boolean | `true` | obraz bez zmian magazynów od poprzedniego nie jest zapisywany |

## Flagi

| Flaga | Skutek | Błąd, kod 1 |
|---|---|---|
| `-c`, `--continue` | najnowsza sesja katalogu roboczego | terminal bez sesji: `No conversation found to continue`; wydruk i usługa bez sesji: nowa sesja |
| `-r`, `--resume [id\|ścieżka\|tytuł]` | wskazana sesja; w terminalu bez wartości wykaz 20 najnowszych sesji katalogu roboczego | `No conversation found with session ID: <id>`; sesja innego katalogu w terminalu: `This conversation is from a different directory.` z poleceniem `cd <katalog> && danaco-code --resume <id>` |
| `--fork-session` | z `--resume`/`--continue`: dalsza rozmowa w nowej sesji z kopią łańcucha | — |
| `--session-id <UUID>` | identyfikator nowej (także rozwidlonej) sesji | `Error: Invalid session ID. Must be a valid UUID.`; `Error: Session ID <id> is already in use.`; bez `--fork-session` przy wznowieniu: `Error: --session-id can only be used with --continue or --resume if --fork-session is also specified.` |
| `--resume-session-at <uuid>` | wydruk z `--resume`: rozmowa do wpisu włącznie | `No message found with message.uuid of: <uuid>` |
| `--resume-drops-turn <uuid>` | z `--resume-session-at`: odmowa, gdy odcinany zakres zawiera wpisy spoza tury | `Resume rejected by --resume-drops-turn: resuming at <at> would discard entries not attributable to turn <uuid>: <powód>` |
| `--reply-on-resume` | tura kontynuacji przerwanej tury rusza od razu po wznowieniu | — |
| `--no-session-persistence` | wydruk i usługa: bez plików sesji, dziennik w pamięci | poza `-p`: `Error: --no-session-persistence can only be used with --print mode.` |

## Zapis transkryptu

| Zdarzenie | Wpis |
|---|---|
| otwarcie sesji z zapisem | `system`/`session_start` z `transition` (`new`, `clear`, `fork`, `branch`, `migrated`) i `model` |
| wiadomość Operatora po hooku | `file-history-snapshot` tury, potem `user` z `turn` i `origin: {"kind": "human"}` |
| `toolStart` | wpis `assistant` z wywołaniami i `requestId` |
| `toolEnd` | wynik narzędzia od razu jako wpis `user` z `sourceToolAssistantUUID`, zanim pętla wyśle kolejne żądanie; kolejne wyniki tej samej odpowiedzi są dalszymi wpisami tej samej wiadomości, a wiadomość `user` z wynikami przejmuje te wpisy |
| bloki dołączone do zapisanej wiadomości `user` | wpis `user` z dodanymi blokami (`origin: {"kind": "task-notification"}`, przy kontynuacji `{"kind": "auto-continuation"}` z `isMeta: true`) |
| koniec tury | `system`/`turn_duration` z `turn`, `end`, `durationMs`, `messageCount` |
| kompakcja rozmowy (automatyczna, `/compact`, częściowa) | `system`/`compact_boundary` z `parentUuid: null`, `logicalParentUuid` (liść przed granicą) i `compactMetadata` z wyniku kompakcji (`trigger` `auto` albo `manual`, `preTokens`, `messagesSummarized`), potem wiadomości nowej historii w jej kolejności: `user` ze streszczeniem i `isCompactSummary: true` oraz wiadomości zachowane dosłownie (początek tury z `turn` po przeindeksowaniu tur); zapis wywołuje reakcja po kompakcji `afterCompaction` w `src/engine/engine.ts` |
| `/rename`, tytuł z hooka, tytuł gałęzi | `custom-title` ze źródłem `user`, `hook`, `branch` |
| start sesji i zmiana modelu | `model` |
| zmiana trybu uprawnień | `permission-mode` |
| przewinięcie, przywrócenie gałęzi, `--resume-session-at` | `last-prompt` z `leafUuid`, `reason` (`rewind`, `restore`, `resume_at`) |
| pytanie o zgodę | `permission-request` o stanach `asked`, `answered`, `withdrawn` |

Wpisy rozmowy mają pola `uuid`, `parentUuid`, `sessionId` (zawsze sesja pliku), `timestamp`, `cwd`,
`version`, `isSidechain: false`, `userType: "external"`, `entrypoint` (`terminal`, `print`,
`service`), `sessionKind` (`DANACO_CODE_CLI_SESSION_KIND`, domyślnie `interactive`) i `gitBranch` (jak
`git rev-parse --abbrev-ref HEAD`, `HEAD` przy odłączonym wskaźniku, brak poza repozytorium). Wpisy
`user` jednej tury mają wspólne `promptId`. Kopia przy rozwidleniu ma pole `forkedFrom: {sessionId,
messageUuid}` ze źródłem.

Plik jest dopisywany; zapis nie przechowuje pozycji w pliku, więc zmiana wiersza w miejscu przez hook
zostaje. Wyjątkiem jest kompakcja pliku: po zapisie granicy kompakcji plik od 5 242 880 B traci wpisy
rozmowy, `file-history-snapshot` i `last-prompt` sprzed ostatniej granicy; zostają `session_start`,
`permission-request`, wiersze nieczytelne, typy nieznane i rodzice wpisów za granicą, a ostatnie
`custom-title`, `model` i `permission-mode` trafiają tuż za granicę. Przebieg odzyskujący mniej niż 10%
pliku jest pomijany. Nowy plik powstaje jako plik tymczasowy i zastępuje transkrypt tylko wtedy, gdy
transkrypt nie zmienił się od odczytu. Wynik trafia do dziennika zdarzeniem `transcript.compacted`
(`bytesBefore`, `bytesAfter`), `transcript.compact_skipped` (`bytesBefore`, `reclaimableBytes`) albo
`transcript.compact_failed` (`reason`: `snapshot_mid_line`, `source_changed`, `io`).

## Odczyt i łańcuch

1. Wiersz niebędący JSON jest pomijany i liczony w `skippedLines`.
2. Liść: ostatni wpis rozmowy w kolejności pliku albo `leafUuid` późniejszego `last-prompt`.
3. Łańcuch: od liścia po `parentUuid`. Przy brakującym albo już odwiedzonym rodzicu odczyt dobiera
   rodzica zastępczego: najpóźniejszy nieodwiedzony wpis rozmowy o znaczniku czasu nie późniejszym
   niż wpis bieżący i co najwyżej 5 s wcześniejszym. Bez rodzica zastępczego łańcuch kończy się na
   wpisie bieżącym (łańcuch częściowy). Błąd `The saved conversation in <ścieżka> has a broken entry
   chain.` występuje tylko przy pustym łańcuchu.
4. Wiadomości: wpisy `user` i `assistant` od ostatniej granicy kompakcji; kolejne wpisy `user` łączą
   się w jedną wiadomość.
5. Metadane: ostatni `custom-title`, `model`, `permission-mode`; wszystkie `file-history-snapshot` i
   `permission-request`. Tytuł bez `custom-title`: pierwsze 100 znaków pierwszej wiadomości Operatora.

## Migracja history.json

Katalog sesji z `history.json` (wersja 1 albo 2) bez transkryptu dostaje `transcript.jsonl` przy
pierwszym wznowieniu z zapisem; `history.json` zostaje bez zmian. Odwzorowanie: `session_start` z
`transition: "migrated"` i `source: "history.json"`, wiadomości w kolejności tablicy, wiadomość tury
z `turn` i `origin`, `turn_duration` dla tury zakończonej, tury usunięte kompakcją przed granicą,
wpis `model` oraz `custom-title` (źródło `hook`) z pola `title` wersji 2. Inna wersja albo brak
tablicy `messages`: `The saved conversation in <ścieżka> has an unsupported format.`

## Otwarcie sesji

| `SessionLaunch` | Skutek |
|---|---|
| `new` | nowy UUID albo `sessionId`; katalog `$ROOT/<id>`; zdarzenie `session.identified` |
| `new` z `clearOf` (`/clear`) | nowa sesja z tożsamością sesji czyszczonej: przejście `clear` z `setCurrentAsParent`, pusta historia tur; `session_start` z `transition: "clear"` i `parentSessionId` |
| `resume` | wczytanie, przejście `resume`; zapis dopisuje do tego samego pliku |
| `resume` z `fork` | nowa sesja; `session_start` z `transition` `fork` albo `branch`, `parentSessionId`, `parentLeafUuid`; kopie wpisów łańcucha źródła z `sessionId` nowej sesji, `parentUuid` równym poprzedniej kopii (pierwsza wskazuje nowy `session_start`, granica kompakcji ma `null`), polem `forkedFrom` i bez `sessionKind`; `session_start` źródła nie jest kopiowany; przejście `fork` albo `branch` w dzienniku; transkrypt źródła bez zmian |
| `resume` z `resumeAt` | `last-prompt` z `reason: "resume_at"` |
| `resume` z `dropsTurn` | strażnik w kolejności pierwowzoru; powody: `declared turn id is not a UUID`, `range does not start with the declared turn prompt; first discarded entry N [type=…, uuid=…]`, `declared turn id names a non-prompt user entry`, `declared turn id names an externally-sourced entry`, `range contains a compaction summary`, `range contains an externally-sourced user entry` (powiadomienie o zadaniu w tle), `range contains a user entry not attributable to the declared turn`, `range contains an unrecognized entry`; powody wpisów po wiadomości tury kończą się `; entry N [type=…, uuid=…]` |
| `persist: false` | katalog tymczasowy narzędzi usuwany przy zamknięciu, dziennik w pamięci, brak plików sesji |

`--continue` wybiera sesję katalogu roboczego (`cwd` wpisu `session_start`) z wiadomością Operatora,
o `sessionKind` równym `interactive` i bez blokady żywego procesu; wygrywa największe `lastActivity`.

## Przerwana tura

| Ostatni wpis rozmowy | `turn_duration` po nim | Klasa | `tail` |
|---|---|---|---|
| dowolny | jest | `none` | — |
| `assistant` bez `tool_use` | brak | `none` | `reply` |
| wiadomość Operatora | brak | `interrupted_prompt` | — |
| `assistant` z `tool_use` bez wyników | brak | `interrupted_turn` | `unresolved_call` |
| `user` z wynikami narzędzi | brak | `interrupted_turn` | `tool_result` |
| `user` z `origin.kind` `task-notification` | brak | `interrupted_turn` | `task_notification` |
| `user` ze streszczeniem | brak | `none` | `compact_summary` |

Wywołanie bez wyniku dostaje wynik zastępczy `is_error: true`: przy zgodzie bez odpowiedzi tekst o
wygasłej zgodzie (wpis `permission-request` przechodzi w `withdrawn`, usługa wysyła po wierszu `init`
`control_cancel_request`), w kopii rozwidlonej przy wywołaniu z wpisu skopiowanego (`forkedFrom`)
tekst `[Tool call result not in this copy: …]`, w pozostałych przypadkach `[Tool call interrupted: …]`.
Przerwana tura nieaktualna według `DANACO_CODE_CLI_ENGINE_RESUME_INTERRUPTED_TURN_MAX_AGE_MS` nie jest
kontynuowana. Każde wznowienie zapisuje `system`/`session_resumed` z `interruption`, `tail`, `stale`,
`ageMinutes`, `continued`.

Kontynuacja (`DANACO_CODE_CLI_ENGINE_RESUME_PROMPT` dla `interrupted_turn`, sama niezakończona wiadomość dla
`interrupted_prompt`) rusza od razu po wznowieniu wyłącznie przy `--reply-on-resume` albo
`DANACO_CODE_CLI_ENGINE_RESUME_INTERRUPTED_TURN=true`: w terminalu po banerze, w usłudze po wierszu `init`.
Bez nich model nie działa bez polecenia: treść kontynuacji dołącza do pierwszej tury, którą zaczyna
wiadomość Operatora (także w trybie wydruku) albo zdarzenie zadania w tle, a tura zachowuje numer.

## Model i tryb uprawnień przy wznowieniu

Model: flaga `--model`, zmienna `DANACO_CODE_CLI_ENGINE_MODEL`, ostatni wpis `model`, wartość domyślna klucza
`MODEL`. Tryb `plan` wraca bez flagi `--permission-mode`, gdy ostatni `permission-mode` ma `plan`, a
sesja nie jest rozwidleniem; zgody poprzedniego procesu nie są przywracane.

## Przewijanie

| Wejście | Skutek |
|---|---|
| `/rewind` | wykaz tur z punktem kontrolnym sprzed tury (`cp-0` dla tury 1) |
| `/rewind <tura> [both\|conversation\|code]`, terminal | podgląd `SessionRewind`, pytanie `Rewind to turn <tura>? [y/N] `, pliki przez `SessionCheckpoint action=restore`, rozmowa przez `TurnDriver.truncate`, wiersz wejścia z treścią odciętej wiadomości |
| `/rewind ...`, usługa | wykonanie bez pytania, wiersz `local_command_output` |
| `rewind_conversation` | `{rewound, prefillText, precedingAssistantUuid, error?, reason?}`; powody `target_not_found`, `target_splits_tool_call`, `turn_running`, `expired` |
| `rewind_files` | `{canRewind, filesChanged, error?}`; brak punktu: `The selected snapshot was not found`; brak przywróconych plików: `No files were restored: <N> files failed (backup missing, or the file could not be updated)` |

Odcięcie nie usuwa wpisów: `last-prompt` przestawia liść, a jądro sesji wykonuje `history.forkAt` i
`history.undo` dla każdej odciętej tury.

## Polecenia w trakcie rozmowy

| Polecenie | Terminal | Usługa |
|---|---|---|
| `/resume [id\|tytuł]` (alias `/continue`) | wykaz albo zamknięcie sesji i otwarcie wskazanej z banerem `Resumed session <id> (<tytuł>).` | to samo z nowym wierszem `init` |
| `/fork [prompt]` | kopia bez przejścia: `Forked conversation into session <id>. Resume it with: /resume <id>`; z treścią proces `--resume <id> -p <treść>` w tle | to samo |
| `/branch [tytuł]` | kopia z przejściem i tytułem `<tytuł>` albo `<tytuł sesji> (Branch)` | to samo z nowym wierszem `init` |
| `/clear` (alias `/new`) | nowa sesja z pustą rozmową i przejściem `clear` od sesji bieżącej | to samo z nowym wierszem `init` |
| `/rename <tytuł>` | `custom-title` ze źródłem `user` | to samo |

## Jądro sesji i dziennik zdarzeń

Jądro (`SessionKernel` z magazynami `session` i `history`) pracuje na tym samym dzienniku co zapis
zużycia. Przejścia tożsamości: `resume` (wznowienie), `fork` i `branch` (rozwidlenie), `clear`
(`/clear`). Zdarzenia: `session.identified`, `session.project.changed`, `session.transitioned`,
`session.image` (obraz w `$ROOT/<id>/images`), `history.turn.begun` (`turnId` równy `uuid` wiadomości
Operatora), `history.request.attached`, `history.turn.ended`, `history.turn.compacted`,
`history.forked`, `history.undone`, `usage.settled` i zdarzenia kompakcji pliku transkryptu.
Wznowienie odtwarza stan z najnowszego obrazu i dalszych zdarzeń albo z całego dziennika. Po
zamknięciu sesji wywołanie sesji narzędzi natywnych kończy się błędem `ERR_ENGINE_SESSION` `The
session is closed.` bez otwarcia nowej sesji narzędzi.

## Sesje agentów

Proces Code CLI agenta startuje z `--session-id <UUID>` albo `--resume <cliSession>`; wpis
`session_start` ma `sessionKind` z `DANACO_CODE_CLI_SESSION_KIND` i `parentSessionId` z
`DANACO_PARENT_SESSION`. Sesja otwarta w innym żywym procesie daje `Error: Session <id> is open in
process <pid>.` (kod 1), a ponowne uruchomienie procesu roboczego zwraca
`resume_session_live_elsewhere`. Zadanie nieaktywne wznawiane bez `--reply-on-resume` nie zaczyna tury.

## Testy

| Plik | Zakres |
|---|---|
| `tests/engine/transcript.test.ts` | zapis i odczyt transkryptu, wyniki narzędzi zaraz po wykonaniu, pola wpisów, gałąź git, rodzic zastępczy, strażnik `--resume-drops-turn`, migracja wersji 1 i 2 |
| `tests/session/transcript-compact.test.ts` | kompakcja pliku transkryptu i zdarzenia dziennika |
| `tests/session/kernel.test.ts` | tożsamość nowej sesji, tury, odcięcie, przywrócenie gałęzi, rozwidlenie, `/clear` |
| `tests/core/journal.test.ts` | wiersz urwany i prawa 0600 dziennika |
| `tests/engine/native-link.test.ts` | sesja narzędzi po zamknięciu i zamknięcie sesji narzędzi wszystkich katalogów połączenia; wydanie kolejki Operatora po turze z raportem i po zmianie kolejki |
| `tests/session/*.test.ts` | procesy `bun src/cli.ts` na zaślepce bramy: wznowienie, kontynuacja, rozwidlenie, `/clear`, przewijanie, blokada, agenci |

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
