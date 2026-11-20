# Program Vm

| | |
|---|---|
| **Klucz programu** | `vm` |
| **Katalog** | `native/vm` (eksport `tools` z `index.ts`) |
| **Licencja** | `native/vm/LICENSE` |
| **Odpowiednik MCP** | `vm` (`vm/danaco_vm/pools.py`, `catalog.py`) |
| **Interfejs wstrzykiwany** | `vm_client` (`VmClient` z `index.ts`); bez niego klient procesowy polecenia `danaco-vm` |

## Narzędzia

Narzędzia nie mają poleceń wewnętrznych: nazwa `Vm<Pula><Operacja>` wskazuje pulę i operację. Parametr MCP `job` nosi nazwę `vm_session`; parametr `wait_s` nie istnieje.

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

## Zgodność z MCP

Każdy parametr narzędzi MCP `vm` ma odpowiednik o tej samej nazwie, poza dwiema zmianami z tabeli wyżej. Różnice zachowania i braki z uzasadnieniem:

| Zachowanie MCP | Natywnie | Uzasadnienie |
|---|---|---|
| `VmCatalog` bez `pool`: wykaz statyczny | wykaz statyczny; `occupancy=true` dołącza wolne gniazda i kolejkę | zajętość wymaga procesu klienta (około 125 ms), więc jest na żądanie |
| `Info` i `VmCatalog` zwracają skill w wyniku | skill i pełny opis w pliku sesji, w wyniku skrót i ścieżka; `section` zwraca jedną sekcję | limit znaków wyniku |
| `Stop` zatrzymuje od razu | dwa kroki: plan, potem `plan_id` | wymaganie dwóch kroków dla usunięć; maszyna i dane znikają |
| `Input` (VNC): `click {button}` klika w miejscu ostatniego `move` | to samo, a `click {x, y}` dostaje własny ruch; `click` bez współrzędnych i bez `move` w serii jest błędem | klient liczy położenie wskaźnika od zera w każdym wywołaniu, więc takie kliknięcie trafiałoby w punkt 0,0 |
| `Input` (VNC): brak `drag` i `scroll` | brak; `key_combo` jako zapis klienta `ctrl-s` | klient `danaco-vm` przyjmuje wyłącznie `move`, `click`, `type`, `paste`, `key`, `pause` |
| `Install`: odpowiedź klienta | nazwa pakietu z pola `pakiet` odpowiedzi; wersji i aktywności startowej klient nie podaje | odczyt wykonuje usługa maszyn na urządzeniu; przy braku pola `run=true` wymaga `package` |
| `Stop` puli Android | plan bez wykazu niepobranych plików | urządzenie nie ma jednego katalogu pracy; pobranie przyjmuje ścieżki urządzenia |

## Samoczynne zatrzymanie (`ttl_min`)

`Start` z `ttl_min` ustawia zadanie odroczone rdzenia `vm-ttl-<pula>-<skrót sesji>` (`context.deferred`), które po upływie limitu wywołuje `Vm<Pula>Stop` z `idle_stop=true`. Każda operacja na maszynie poza `Info` i `Status` przesuwa termin. Wywołanie z `idle_stop=true` zatrzymuje wyłącznie sesję po limicie (po pobraniu `get_on_stop`), a wcześniej podaje pozostały czas, więc nie omija planu zatrzymania. Wynik jest doręczany zdarzeniem `result`; pole `data` niesie `pool`, `vm_session`, `state` i `reason: "idle"`.

## Pliki

| Plik | Zawartość |
|---|---|
| `/danaco-nexus/danaco-projects/danaco-code-mcp/native/vm/index.ts` | eksport `tools`, typ `VmClient` |
| `/danaco-nexus/danaco-projects/danaco-code-mcp/native/vm/factory.ts` | schematy, opisy i wspólny przebieg wywołania narzędzi pul |
| `/danaco-nexus/danaco-projects/danaco-code-mcp/native/vm/catalog.ts` | `VmCatalog`, wykaz maszyn, skille, przydział profilu |
| `/danaco-nexus/danaco-projects/danaco-code-mcp/native/vm/operations.ts` | info, status, start, stop |
| `/danaco-nexus/danaco-projects/danaco-code-mcp/native/vm/idle.ts` | samoczynne zatrzymanie po `ttl_min` na zegarze rdzenia, znacznik użycia maszyny |
| `/danaco-nexus/danaco-projects/danaco-code-mcp/native/vm/exec.ts` | polecenia w maszynie |
| `/danaco-nexus/danaco-projects/danaco-code-mcp/native/vm/transfer.ts`, `files.ts` | wysyłka i pobranie plików |
| `/danaco-nexus/danaco-projects/danaco-code-mcp/native/vm/screen.ts`, `png.ts` | zrzut ekranu, wejście, obróbka PNG |
| `/danaco-nexus/danaco-projects/danaco-code-mcp/native/vm/android.ts`, `studio.ts` | operacje emulatora i sandboxa projektowego |
| `/danaco-nexus/danaco-projects/danaco-code-mcp/native/vm/client.ts`, `call.ts`, `state.ts`, `output.ts`, `settings.ts`, `names.ts` | klient, wywołanie, stan sesji, kształt wyniku, ustawienia, nazwy |
