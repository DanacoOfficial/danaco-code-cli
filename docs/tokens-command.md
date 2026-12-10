<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/tokens-command.md -->
<!-- Responsibility:   Documents tokens-command.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.0.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Polecenie `danaco-code tokens`

Liczy tokeny wejściowe punktem `POST /v1/messages/count_tokens` dla wskazanego modelu. Liczba tokenów zależy od modelu, więc `--model` jest wymagany. Nie używaj tokenizerów innych dostawców (np. tiktoken): zaniżają liczbę tokenów Claude o około 15–20% dla zwykłego tekstu, a dla kodu i tekstu nieangielskiego o więcej.

## Użycie

```
danaco-code tokens count --model <id> <plik | ->
danaco-code tokens diff  --model <id> <plik> [--from <ref-git> | --against <plik>]
```

- `count`: liczy tokeny pliku; `-` czyta standardowe wejście.
- `diff`: liczy tokeny bieżącej wersji pliku i wersji porównywanej, a wynik to różnica (bieżąca minus porównywana, ze znakiem). Punkt jest bezstanowy, więc każda wersja jest liczona osobnym żądaniem. Wersja porównywana pochodzi z `git show <ref>:./<plik>` (`--from`, domyślnie `HEAD`) albo z drugiego pliku (`--against`). `--from` i `--against` wykluczają się; `-` nie jest dozwolone w `diff`. Ref zaczynający się od `-` jest odrzucany.
- Wiadomość jest wysyłana jako pojedyncza wiadomość `user` z całą treścią pliku.

## Uwierzytelnienie

Polecenie używa tej samej ścieżki co sesja: `createApiSession` (adres interfejsu i zalogowane konto) oraz `messages.countTokens` z SDK. Bez logowania kończy się błędem.

## Kody wyjścia

| Kod | Znaczenie |
|---|---|
| 0 | powodzenie |
| 1 | błąd odczytu pliku, błąd git albo błąd punktu liczenia |
| 2 | błędne użycie (brak `--model`, nieznana flaga, zła liczba plików, wykluczające się opcje) |

## Przykład

```
danaco-code tokens count --model <id> danaco.md
danaco-code tokens diff --model <id> danaco.md --from main
```

Moduły: `packages/engine/src/api/tokens-command.ts` (logika z wstrzykiwanymi portami), `apps/cli/src/cli.ts` (`tokensMode`). Klucze komunikatów: `tokens.*` w `packages/i18n/messages`.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
