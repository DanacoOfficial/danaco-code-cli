<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/telemetry.md -->
<!-- Responsibility:   Documents telemetry.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

<!--
Dokument:         Telemetria i jej wyłączenie
Odpowiedzialność: Dokument opisuje opcjonalną telemetrię Code CLI: sygnały, kolejność włączania i wyłączania, zmienne konfiguracji z wartościami domyślnymi, eksportery oraz maskowanie danych wrażliwych.
Zależności:       Moduły src/telemetry oraz src/engine/telemetry-link.ts.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Telemetria i jej wyłączenie

Dokument opisuje opcjonalną telemetrię Code CLI: sygnały, eksportery, konfigurację, maskowanie danych
wrażliwych oraz sposoby wyłączenia. Telemetria jest domyślnie wyłączona. Przy wyłączonej telemetrii
wszystkie jej operacje kończą się natychmiast i nie wykonują żadnej pracy.

## 1. Zakres

Po włączeniu telemetria obejmuje trzy sygnały:

| Sygnał | Zawartość | Włączenie |
|---|---|---|
| dzienniki | rekordy zdarzeń sesji i błędów z poziomem wagi | `DANACO_CODE_CLI_TELEMETRY_LOGS_ENABLED` |
| ślady | spany tur, wywołań narzędzi i agentów oraz czasy żądań do modelu | `DANACO_CODE_CLI_TELEMETRY_TRACES_ENABLED` |
| metryki | pomiary narzędzi, rozliczenia kosztów i zużycie tokenów, czasy żądań | `DANACO_CODE_CLI_TELEMETRY_METRICS_ENABLED` |

Źródłem danych są zdarzenia sesji, księga kosztów, pomiary narzędzi, błędy oraz obserwator transportu
żądań do modelu. Telemetria nie zmienia działania sesji: błędy eksportu są pochłaniane i nie
przerywają pracy.

## 2. Włączanie i wyłączanie

Kolejność rozstrzygania:

1. `DANACO_CODE_CLI_TELEMETRY_DISABLED=true` wyłącza telemetrię bezwzględnie, niezależnie od pozostałych
   zmiennych: nie powstaje żaden eksporter, nie jest rejestrowany żaden pomiar i nie jest wysyłane
   żadne żądanie.
2. Gdy ustawiono `DANACO_CODE_CLI_TELEMETRY`, jej wartość logiczna rozstrzyga o włączeniu.
3. W przeciwnym razie rozstrzyga `DANACO_CODE_CLI_TELEMETRY_ENABLED` (domyślnie `false`).

Włączenie telemetrii nie włącza jeszcze żadnego sygnału ani eksportera: wymagane jest ustawienie
co najmniej jednego sygnału z sekcji 1 i co najmniej jednego eksportera.

Przykłady:

```
# całkowite wyłączenie, nadrzędne wobec wszystkich ustawień
export DANACO_CODE_CLI_TELEMETRY_DISABLED=true

# eksport plikowy dzienników i metryk
export DANACO_CODE_CLI_TELEMETRY_ENABLED=true
export DANACO_CODE_CLI_TELEMETRY_LOGS_ENABLED=true
export DANACO_CODE_CLI_TELEMETRY_METRICS_ENABLED=true
export DANACO_CODE_CLI_TELEMETRY_EXPORTERS=jsonl
export DANACO_CODE_CLI_TELEMETRY_EXPORT_DIR=/ścieżka/do/katalogu-eksportu

# eksport do odbiornika OTLP przez HTTP
export DANACO_CODE_CLI_TELEMETRY_ENABLED=true
export DANACO_CODE_CLI_TELEMETRY_TRACES_ENABLED=true
export DANACO_CODE_CLI_TELEMETRY_EXPORTERS=otlp
export DANACO_CODE_CLI_TELEMETRY_ENDPOINT=https://kolektor.example.com
export DANACO_CODE_CLI_TELEMETRY_HEADERS=authorization=Bearer <token>
```

## 3. Zmienne konfiguracji

Wartość niepoprawna jest zastępowana wartością domyślną.

| Zmienna | Wartość domyślna | Znaczenie |
|---|---|---|
| `DANACO_CODE_CLI_TELEMETRY_DISABLED` | `false` | jawne wyłączenie telemetrii o najwyższym pierwszeństwie |
| `DANACO_CODE_CLI_TELEMETRY` | nieustawiona | zmienna nadrzędna włączająca telemetrię; gdy ustawiona, ma pierwszeństwo przed `DANACO_CODE_CLI_TELEMETRY_ENABLED` |
| `DANACO_CODE_CLI_TELEMETRY_ENABLED` | `false` | włączenie telemetrii |
| `DANACO_CODE_CLI_TELEMETRY_LOGS_ENABLED` | `false` | włączenie sygnału dzienników |
| `DANACO_CODE_CLI_TELEMETRY_TRACES_ENABLED` | `false` | włączenie sygnału śladów |
| `DANACO_CODE_CLI_TELEMETRY_METRICS_ENABLED` | `false` | włączenie sygnału metryk |
| `DANACO_CODE_CLI_TELEMETRY_LOG_LEVEL` | `warn` | próg wagi dziennika |
| `DANACO_CODE_CLI_TELEMETRY_LOG_FORMAT` | `json` | format dziennika: `json` albo `text` |
| `DANACO_CODE_CLI_TELEMETRY_EXPORTERS` | pusta lista | lista eksporterów oddzielonych przecinkami: `jsonl`, `console`, `otlp`, `noop`; nazwy nieznane są pomijane |
| `DANACO_CODE_CLI_TELEMETRY_EXPORT_DIR` | pusty | katalog eksportu plikowego; bez wartości eksporter `jsonl` niczego nie zapisuje |
| `DANACO_CODE_CLI_TELEMETRY_ENDPOINT` | pusty | adres bazowy odbiornika OTLP; akceptowane są wyłącznie `http` i `https` bez danych uwierzytelniających w adresie; adres niepoprawny jest traktowany jak brak |
| `DANACO_CODE_CLI_TELEMETRY_HEADERS` | pusta lista | nagłówki żądań eksportu sieciowego w postaci `klucz=wartość`, oddzielone przecinkami |
| `DANACO_CODE_CLI_TELEMETRY_TIMEOUT_MS` | `10000` | limit czasu pojedynczego żądania eksportu, ms |
| `DANACO_CODE_CLI_TELEMETRY_SAMPLE_RATIO` | `1` | współczynnik próbkowania spanów, ograniczony do przedziału od 0 do 1 |
| `DANACO_CODE_CLI_TELEMETRY_METRICS_FLUSH_MS` | `60000` | okres cyklicznego zrzutu metryk, ms |
| `DANACO_CODE_CLI_TELEMETRY_SERVICE_NAME` | `danaco-code` | nazwa usługi w zasobie telemetrii |
| `DANACO_CODE_CLI_TELEMETRY_SERVICE_VERSION` | pusta | wersja usługi w zasobie telemetrii |
| `DANACO_CODE_CLI_TELEMETRY_RESOURCE_ATTRS` | pusta lista | dodatkowe atrybuty zasobu w postaci `klucz=wartość` |
| `DANACO_CODE_CLI_TELEMETRY_MASK_SECRETS` | `true` | maskowanie danych wrażliwych przed eksportem |
| `DANACO_CODE_CLI_TELEMETRY_MAX_QUEUE` | `2048` | pojemność kolejki spanów |
| `DANACO_CODE_CLI_TELEMETRY_SCHEMA_VERSION` | `1` | wersja schematu kodowania |

## 4. Eksportery

| Eksporter | Działanie |
|---|---|
| `jsonl` | zapisuje rekordy do plików `logs.jsonl`, `spans.jsonl` i `metrics.jsonl` w katalogu `DANACO_CODE_CLI_TELEMETRY_EXPORT_DIR` |
| `console` | wypisuje rekordy na wyjściu błędów |
| `otlp` | wysyła dzienniki, spany i metryki w kodowaniu JSON żądaniami `POST` na ścieżki `/v1/logs`, `/v1/traces` i `/v1/metrics` pod adresem `DANACO_CODE_CLI_TELEMETRY_ENDPOINT`; eksport odbywa się w tle, liczba żądań oczekujących jest ograniczona, a błąd sieciowy albo kod odpowiedzi inny niż sukces jest pochłaniany |
| `noop` | nie wykonuje żadnej pracy |

## 5. Maskowanie danych wrażliwych

Gdy `DANACO_CODE_CLI_TELEMETRY_MASK_SECRETS` ma wartość `true`, atrybuty o nazwach wskazujących wartość
sekretną (m.in. zawierające `password`, `secret`, `apikey`, `api_key` lub kończące się na `token`)
są zastępowane znacznikiem maski, a w wartościach tekstowych maskowane są rozpoznawane wzorce
danych wrażliwych, takie jak nagłówki okaziciela, klucze o znanych przedrostkach i tokeny JWT.

## 6. Kody błędów

Telemetria nie zgłasza błędów do sesji: niepoprawne wartości konfiguracji są zastępowane wartościami
domyślnymi, a awarie eksportu są pochłaniane. Nie istnieją kody wyjścia ani kody błędów dla tego
sektora.

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
