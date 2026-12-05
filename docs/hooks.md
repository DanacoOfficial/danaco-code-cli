<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/hooks.md -->
<!-- Responsibility:   Documents hooks.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

<!--
Dokument:         Hooki użytkownika i projektu
Odpowiedzialność: Dokument opisuje ogólny system hooków Code CLI: zdarzenia, format wpisów w plikach ustawień, protokół polecenia hooka, wzorce narzędzi i limity czasu.
Zależności:       Moduły src/hooks.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Hooki użytkownika i projektu

Hook jest poleceniem powłoki, które Code CLI uruchamia przy zdarzeniu cyklu pracy. Hook dostaje ładunek zdarzenia w formacie JSON na standardowym wejściu i może odmówić działania, dołączyć kontekst dla modelu albo wypisać komunikat dla użytkownika. Code CLI nie zawiera żadnych hooków wbudowanych; wszystkie hooki pochodzą z plików ustawień użytkownika i projektu.

## 1. Gdzie leżą hooki

Hooki leżą w kluczu `hooks` plików `danaco.settings.json`:

- w katalogu konfiguracji użytkownika (zmienna `DANACO_CODE_CLI_CODE_CONFIG_DIR` albo katalog właściwy dla systemu),
- w katalogach `.danaco` projektu: katalogu roboczego i jego katalogów nadrzędnych.

Pliki są wczytywane od ogólnych do szczegółowych, a hooki z wszystkich plików działają razem. Plik z błędnym wpisem nie przerywa pracy: Code CLI pomija wpis i wypisuje opis problemu na początku sesji. Zmienna `DANACO_CODE_CLI_HOOK` ustawiona na `false` wyłącza cały system hooków.

## 2. Format

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash|Write",
        "hooks": [{ "type": "command", "command": "./sprawdz.sh", "timeout": 30 }]
      }
    ],
    "SessionStart": [{ "hooks": [{ "type": "command", "command": "echo gotowe" }] }]
  }
}
```

Pole `matcher` jest wyrażeniem regularnym dopasowywanym do nazwy narzędzia i dotyczy zdarzeń `PreToolUse`, `PostToolUse`, `PostToolUseFailure` i `PermissionRequest`; pole puste albo `*` obejmuje wszystkie narzędzia. Pole `timeout` podaje limit czasu w sekundach (domyślnie 60). Typ hooka to zawsze `command`.

## 3. Zdarzenia

`PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `PostToolBatch`, `UserPromptSubmit`, `SessionStart`, `SessionEnd`, `Stop`, `SubagentStop`, `SubagentStart`, `StopFailure`, `PermissionRequest`, `PreCompact`, `PostCompact`, `Notification`, `InstructionsLoaded`, `CwdChanged`, `FileChanged`, `DirectoryAdded`, `MessageDisplay`.

## 4. Protokół polecenia

Ładunek zawiera `session_id`, `cwd`, `hook_event_name` i pola zdarzenia, na przykład `tool_name`, `tool_input` i `tool_response`. Zmienna `DANACO_PROJECT_DIR` wskazuje katalog roboczy.

| Wynik polecenia | Skutek |
|---|---|
| kod wyjścia 2 | Odmowa działania; tekst ze standardowego wyjścia błędów jest powodem. |
| kod 0 z obiektem JSON | Decyzja z pól `hookSpecificOutput.permissionDecision` (`allow`, `ask`, `deny`) i `decision: "block"`, kontekst z `additionalContext`, komunikat z `systemMessage`. |
| kod 0 bez obiektu JSON | Tekst ze standardowego wyjścia błędów trafia do użytkownika jako komunikat. |
| inny kod albo przekroczenie limitu czasu | Hook jest pomijany; przekroczenie limitu wypisuje komunikat. |

Dla zdarzenia `PermissionRequest` obiekt `hookSpecificOutput.decision` z polem `behavior: "allow"` może dostarczyć `updatedInput` i `updatedPermissions`.

## 5. Test

Testy `tests/hooks/user-hooks.test.ts` i `tests/hooks/engine-hooks.test.ts` sprawdzają wczytywanie z plików ustawień, dopasowanie narzędzi, kody wyjścia, obiekt JSON, limit czasu i dołączanie kontekstu do rozmowy.

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
