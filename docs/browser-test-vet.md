<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/browser-test-vet.md -->
<!-- Responsibility:   Documents browser-test-vet.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.0.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Kontrola wywołań narzędzi przeglądarki w testach E2E

Moduł `packages/engine/src/browser-test/vet.ts` ocenia każdą wiadomość JSON-RPC kierowaną do serwera przeglądarki testów i zwraca `null` (dozwolone) albo powód odmowy pokazywany agentowi. Funkcja `vetBrowserCall(message, config, state)` zmienia `state`; `newVetState(secrets, {headed, secretsUnreadable})` tworzy stan, a `resetBrowserContext(state)` zdejmuje ograniczenia kontekstu po zamknięciu przeglądarki.

## Konfiguracja

`projectDir` (katalog aplikacji), `runsDir` (`<projekt>/.danaco-test/runs`), `allowedOrigins` (`https://host`, `http://localhost:3000`; `*` dopuszcza wszystkie).

## Reguły

- Odrzucane są paczki żądań (tablica JSON-RPC) i narzędzia `browser_drop`, `browser_file_upload`, `browser_install`, `browser_run_code_unsafe`, `browser_route`, `browser_unroute`. Argument `paths` jest odrzucany.
- Sekret (wartość z `secrets`) w `browser_type` albo `browser_fill_form`: wymaga identyfikatora żądania, pola tekstowego (nie suwaka), odwołania do elementu w postaci `e12` lub `f1e12` (nie selektora), braku `submit: true` i `slowly: true`, braku zapisu pliku w tym samym wywołaniu oraz braku wcześniejszego skryptu strony w kontekście. Nieczytelny plik sekretów blokuje wpisywanie.
- Po wpisaniu sekretu do zamknięcia przeglądarki wyłączone są: `browser_evaluate`, `browser_find`, `browser_wait_for` z tekstem, `browser_network_request`, `browser_network_requests` z `filter`, a elementy wskazuje się tylko odwołaniem; do końca sesji wyłączone są `browser_drag`, skróty schowka i przyciski myszy inne niż lewy.
- Przy oknie na pulpicie (`headed`) wyłączone są skróty schowka i przyciski myszy inne niż lewy.
- `browser_press_key` przyjmuje nazwy klawiszy i akordy z modyfikatorami (np. `Control+A`); nierozpoznana część akordu jest odrzucana.
- `filename` i `fileName` muszą wskazywać plik w `runsDir` i wymagają identyfikatora żądania.
- `url` nie może zawierać znaków sterujących, musi należeć do dozwolonych źródeł; `about:blank` jest dozwolone, adres bez schematu dostaje `http://` dla `localhost`, `127.0.0.1`, `[::1]` i `https://` w pozostałych przypadkach.

Moduł jest samodzielną biblioteką; uruchamianie przeglądarki i przebiegów testów nie jest jeszcze częścią silnika.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
