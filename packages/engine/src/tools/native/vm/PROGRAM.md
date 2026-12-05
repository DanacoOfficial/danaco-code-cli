<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/vm/PROGRAM.md -->
<!-- Responsibility:   Documents PROGRAM.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->
# Program Vm

| | |
|---|---|
| **Klucz programu** | `vm` |
| **Katalog** | `native/vm` (eksport `tools` z `index.ts`) |
| **Licencja** | `native/vm/LICENSE` |
| **Odpowiednik MCP** | `vm` (`vm/danaco_vm/pools.py`, `catalog.py`) |
| **Interfejs wstrzykiwany** | `vm_backends` (`VmBackends` z `index.ts`: backendy form `local` i `cloud`); bez niego backendy wbudowane (`createBackends`) |
| **Formy pracy** | `local` (kontener-maszyna na hoście Code CLI) i `cloud` (maszyny chmur Danaco), wybór polem `form` w każdym narzędziu poza `VmCatalog` |
| **Dokumentacja** | `native/vm/guides/<środowisko>-<forma>.md` (osiem trybów, kopia w Code CLI razem z programem; zapis w pliku sesji przez `Vm<Pula>Info`), skille 43 narzędzi z sekcją „Formy pracy” w `native/plugins/vm/tools/<Narzędzie>/SKILL.md` |

## Narzędzia

Narzędzia nie mają poleceń wewnętrznych: nazwa `Vm<Pula><Operacja>` wskazuje pulę i operację. Parametr MCP `job` nosi nazwę `vm_session`; parametr `wait_s` nie istnieje. Parametr `form` (nowy) wybiera formę pracy wywołania.

| Narzędzie | Nazwa MCP | Polecenia | Licencja | Status |
|---|---|---|---|---|
| `VmCatalog` | `VmCatalog` | — | `LICENSE` | zbudowane |
| `VmLinuxInfo` | `VmLinuxInfo` | — | `LICENSE` | zbudowane |
| `VmLinuxStatus` | `VmLinuxStatus` | — | `LICENSE` | zbudowane |
| `VmLinuxStart` | `VmLinuxStart` | — | `LICENSE` | zbudowane |
| `VmLinuxStop` | `VmLinuxStop` | — | `LICENSE` | zbudowane |
| `VmLinuxExec` | `VmLinuxExec` | — | `LICENSE` | zbudowane |
| `VmLinuxUpload` | `VmLinuxUpload` | — | `LICENSE` | zbudowane |
| `VmLinuxGet` | `VmLinuxGet` | — | `LICENSE` | zbudowane |
| `VmWindowsInfo` | `VmWindowsInfo` | — | `LICENSE` | zbudowane |
| `VmWindowsStatus` | `VmWindowsStatus` | — | `LICENSE` | zbudowane |
| `VmWindowsStart` | `VmWindowsStart` | — | `LICENSE` | zbudowane |
| `VmWindowsStop` | `VmWindowsStop` | — | `LICENSE` | zbudowane |
| `VmWindowsExec` | `VmWindowsExec` | — | `LICENSE` | zbudowane |
| `VmWindowsUpload` | `VmWindowsUpload` | — | `LICENSE` | zbudowane |
| `VmWindowsGet` | `VmWindowsGet` | — | `LICENSE` | zbudowane |
| `VmWindowsScreenshot` | `VmWindowsScreenshot` | — | `LICENSE` | zbudowane |
| `VmWindowsInput` | `VmWindowsInput` | — | `LICENSE` | zbudowane |
| `VmAndroidInfo` | `VmAndroidInfo` | — | `LICENSE` | zbudowane |
| `VmAndroidStatus` | `VmAndroidStatus` | — | `LICENSE` | zbudowane |
| `VmAndroidStart` | `VmAndroidStart` | — | `LICENSE` | zbudowane |
| `VmAndroidStop` | `VmAndroidStop` | — | `LICENSE` | zbudowane |
| `VmAndroidExec` | `VmAndroidExec` | — | `LICENSE` | zbudowane |
| `VmAndroidUpload` | `VmAndroidUpload` | — | `LICENSE` | zbudowane |
| `VmAndroidGet` | `VmAndroidGet` | — | `LICENSE` | zbudowane |
| `VmAndroidScreenshot` | `VmAndroidScreenshot` | — | `LICENSE` | zbudowane |
| `VmAndroidInput` | `VmAndroidInput` | — | `LICENSE` | zbudowane |
| `VmAndroidInstall` | `VmAndroidInstall` | — | `LICENSE` | zbudowane |
| `VmAndroidRun` | `VmAndroidRun` | — | `LICENSE` | zbudowane |
| `VmAndroidUi` | `VmAndroidUi` | — | `LICENSE` | zbudowane |
| `VmAndroidLogcat` | `VmAndroidLogcat` | — | `LICENSE` | zbudowane |
| `VmDesignStudioInfo` | `VmDesignStudioInfo` | — | `LICENSE` | zbudowane |
| `VmDesignStudioStatus` | `VmDesignStudioStatus` | — | `LICENSE` | zbudowane |
| `VmDesignStudioStart` | `VmDesignStudioStart` | — | `LICENSE` | zbudowane |
| `VmDesignStudioStop` | `VmDesignStudioStop` | — | `LICENSE` | zbudowane |
| `VmDesignStudioExec` | `VmDesignStudioExec` | — | `LICENSE` | zbudowane |
| `VmDesignStudioUpload` | `VmDesignStudioUpload` | — | `LICENSE` | zbudowane |
| `VmDesignStudioGet` | `VmDesignStudioGet` | — | `LICENSE` | zbudowane |
| `VmDesignStudioScreenshot` | `VmDesignStudioScreenshot` | — | `LICENSE` | zbudowane |
| `VmDesignStudioInput` | `VmDesignStudioInput` | — | `LICENSE` | zbudowane |
| `VmDesignStudioSheet` | `VmDesignStudioSheet` | — | `LICENSE` | zbudowane |
| `VmDesignStudioRender` | `VmDesignStudioRender` | — | `LICENSE` | zbudowane |
| `VmDesignStudioPreview` | `VmDesignStudioPreview` | — | `LICENSE` | zbudowane |
| `VmDesignStudioProfile` | `VmDesignStudioProfile` | — | `LICENSE` | zbudowane |

## Zmiany nazw względem MCP

| MCP | Natywnie | Powód |
|---|---|---|
| parametr `job` | `vm_session` | zakaz członu `job` w nazwach parametrów |
| parametr `wait_s` (`Start`, `Sheet`, `Render`) | usunięty | zakaz blokującego oczekiwania; wynik doręcza rdzeń |
| — | parametr `form` (wszystkie narzędzia poza `VmCatalog`) | nowy: forma pracy `local` albo `cloud`; bez pola forma sesji z rejestru, potem `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT`; w `Vm<Pula>Info` wybiera dokumentację środowiska tej formy (bez pola: obu form) |

## Zgodność z MCP

Każdy parametr narzędzi MCP `vm` ma odpowiednik o tej samej nazwie, poza dwiema zmianami z tabeli wyżej. Różnice zachowania i braki z uzasadnieniem:

| Zachowanie MCP | Natywnie | Uzasadnienie |
|---|---|---|
| `VmCatalog` bez `pool`: wykaz statyczny | wykaz statyczny ze stanem obu form; `occupancy=true` dołącza wolne gniazda i kolejkę każdej dostępnej formy | zajętość wymaga zapytania backendu każdej formy, więc jest na żądanie |
| `Info` i `VmCatalog` zwracają skill w wyniku | skill i pełny opis w pliku sesji, w wyniku skrót, ścieżka i stan form; `Info` zapisuje też dokumentację środowiska formy z pola `form` (bez pola: obu form); `section` zwraca jedną sekcję skilla albo rozdział tej dokumentacji | limit znaków wyniku |
| `Stop` zatrzymuje od razu | dwa kroki: plan, potem `plan_id` | wymaganie dwóch kroków dla usunięć; maszyna i dane znikają |
| `Input` (VNC): `click {button}` klika w miejscu ostatniego `move` | to samo, a `click {x, y}` dostaje własny ruch; `click` bez współrzędnych i bez `move` w serii jest błędem; akcja `click` żądania niesie współrzędne | położenie wskaźnika jest liczone od zera w każdym wywołaniu, więc takie kliknięcie trafiałoby w punkt 0,0 |
| `Input` (VNC): brak `drag` i `scroll` | brak; `key_combo` jako klawisz łączony `ctrl-s` | ekran VNC maszyn przyjmuje wyłącznie `move`, `click`, `type`, `paste`, `key`, `pause` |
| `Install`: odpowiedź usługi maszyn | nazwa pakietu z pola `pakiet` odpowiedzi; wersji i aktywności startowej odpowiedź nie podaje | odczyt wykonuje usługa maszyn na urządzeniu; przy braku pola `run=true` wymaga `package` |
| `Stop` puli Android | plan bez wykazu niepobranych plików | urządzenie nie ma jednego katalogu pracy; pobranie przyjmuje ścieżki urządzenia |

## Samoczynne zatrzymanie (`ttl_min`)

`Start` z `ttl_min` ustawia zadanie odroczone rdzenia `vm-ttl-<pula>-<skrót sesji>` (`context.deferred`), które po upływie limitu wywołuje `Vm<Pula>Stop` z `idle_stop=true`. Każda operacja na maszynie poza `Info` i `Status` przesuwa termin. Wywołanie z `idle_stop=true` zatrzymuje wyłącznie sesję po limicie (po pobraniu `get_on_stop`) w formie zapisanej w rejestrze sesji, a wcześniej podaje pozostały czas, więc nie omija planu zatrzymania. Wynik jest doręczany zdarzeniem `result`; pole `data` niesie `pool`, `vm_session`, `state` i `reason: "idle"`.

## Pliki

| Plik | Zawartość |
|---|---|
| `native/vm/index.ts` | eksport `tools`, `BACKENDS_SERVICE`, `FORMS`, `createBackends`, typy kontraktu backendów |
| `native/vm/factory.ts` | schematy, opisy i wspólny przebieg wywołania narzędzi pul z wyborem formy |
| `native/vm/catalog.ts` | `VmCatalog`, wykaz maszyn, katalog wzorców formy lokalnej (położenie w `catalog-location.ts`, synchronizacja https albo rsync), skille, przydział profilu, stan form |
| `native/vm/guides.ts` | odczyt dokumentacji trybów (`DANACO_CODE_CLI_TOOLS_VM_GUIDES_DIR`), zapis w `$DANACO_SESSION/native/vm/guides/`, nagłówki i rozdziały dla `section` |
| `native/vm/guides/` | dokumentacja ośmiu trybów: `linux-local.md`, `linux-cloud.md`, `windows-local.md`, `windows-cloud.md`, `android-local.md`, `android-cloud.md`, `design-studio-local.md`, `design-studio-cloud.md` |
| `native/vm/operations.ts` | info (opis puli, dokumentacja środowiska, stan form), status, start, stop |
| `native/vm/idle.ts` | samoczynne zatrzymanie po `ttl_min` na zegarze rdzenia, znacznik użycia maszyny |
| `native/vm/exec.ts` | polecenia w maszynie |
| `native/vm/transfer.ts`, `files.ts` | wysyłka i pobranie plików |
| `native/vm/screen.ts`, `png.ts` | zrzut ekranu, wejście, obróbka PNG |
| `native/vm/android.ts`, `studio.ts` | operacje emulatora i sandboxa projektowego |
| `native/vm/requests.ts`, `backend.ts`, `forms.ts` | żądania niezależne od formy, kontrakt backendu formy, wybór formy i rejestr sesji |
| `native/vm/archive.ts` | archiwa tar.gz zgodne z archiwami maszyn Danaco |
| `native/vm/local/` | backend formy lokalnej i jego rdzeń (środowisko kontenerów, zasoby hosta, kontenery z etykietami, gniazda i sesje, dostęp do maszyn przez transport SSH Code CLI w `access.ts`, akceleracja według systemu hosta w `acceleration.ts`, plan przygotowania hosta w `provision.ts`), ustawienia `DANACO_VM_LOCAL_*`, kontrakt i stosy czterech środowisk (linux i windows z budową wzorca), klient VNC (`vnc.ts`, `rfb.ts`, `cipher.ts`, `keysyms.ts`) |
| `native/vm/local/android.ts`, `android-*.ts` | stos android formy lokalnej: ustawienia `DANACO_CODE_CLI_VM_LOCAL_ANDROID_*`, obraz z Android SDK budowany ze strumienia wejścia, wzorzec AVD, gniazda i kolejka, operacje emulatora przez adb w kontenerze |
| `native/vm/local/studio.ts`, `studio-*.ts` | stos design-studio formy lokalnej: ustawienia `DANACO_CODE_CLI_VM_LOCAL_STUDIO_*`, obraz budowany ze strumienia wejścia, program sesji `studio-sesja` w kontenerze, sesje i gniazda rodzajów, przesył przez katalog wymiany, arkusz, render w osobnym kontenerze |
| `native/vm/cloud/` | backend formy chmury: `backend.ts` (zdolność, wykonanie z limitem czasu i rozliczeniem), `settings.ts` (ustawienia `DANACO_VM_CLOUD_*`), `endpoint.ts` (adresy `unix`, `tls`, `tcp`, token, CA), `connection.ts` (połączenie, uwierzytelnienie, ramki protokołu maszyn Danaco), `link.ts` (łącze wywołania, ponowienia, wyjście), `operations.ts` i `studio.ts` (nagłówki operacji, strefy studia, arkusz, render), `outcome.ts`, `billing.ts` (rozliczenie JSONL) |
| `native/vm/call.ts`, `state.ts`, `output.ts`, `settings.ts`, `branches.ts`, `names.ts` | wywołanie i przekazanie żądania, stan sesji, kształt wyniku, ustawienia wspólne, gałęzie konfiguracji, nazwy |

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
