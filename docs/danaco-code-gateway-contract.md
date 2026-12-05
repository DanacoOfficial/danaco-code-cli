<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/danaco-code-gateway-contract.md -->
<!-- Responsibility:   Documents danaco-code-gateway-contract.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

<!-- Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official -->
<!--
Dokument:         Umowa ścieżek bramy danaco-code dla Danaco Environments i sterowania zdalnego
Odpowiedzialność: Dokument opisuje kształt żądań i odpowiedzi ścieżek /v1/code/environments, /v1/code/sessions, /v1/code/runners i /v1/code/channels, które brama danaco-code musi zaimplementować, aby Code CLI mógł prowadzić sesje na maszynach Danaco i sesje sterowane zdalnie z telefonu.
Zależności:       Moduły src/cloud (klient bramy, program wykonawczy, tryb urządzenia) oraz usługa referencyjna tests/cloud/support/fake-gateway.ts.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Umowa ścieżek bramy danaco-code: środowiska, sesje, programy wykonawcze i kanały

## 1. Przeznaczenie i zakres

Dokument jest umową między Code CLI a bramą danaco-code. Code CLI zna jeden adres zewnętrzny, czyli adres bazowy
interfejsu danaco-code (`DANACO_CODE_CLI_CODE_API_URL`), i wszystkie ścieżki z tego dokumentu buduje względem tego adresu. Umowa
obejmuje cztery zarezerwowane ścieżki:

| Ścieżka | Przeznaczenie |
|---|---|
| `/v1/code/environments` | lista środowisk konta (maszyny Danaco i urządzenia użytkownika) oraz środowisko domyślne |
| `/v1/code/sessions` | sesje: tworzenie, wiadomości, zatwierdzenia, zdarzenia, obecność klienta, przeniesienie na urządzenie oraz wejście i wyjście programu wykonawczego sesji |
| `/v1/code/runners` | programy wykonawcze uruchamiane przez Danaco na maszynach: rejestracja, odbiór sesji, zwolnienie i zgłaszanie błędów |
| `/v1/code/channels` | urządzenia użytkownika zarejestrowane do sterowania zdalnego: rejestracja, polecenia i potwierdzenia |

Kształt odwzorowuje zachowanie dotychczasowego rozwiązania: środowiska z rodzajem i środowiskiem domyślnym, sesje z
długim odpytywaniem zdarzeń, program wykonawczy maszyny, który sam rejestruje się u producenta i pobiera sesje do obsłużenia
(`register`, `poll`, `release`, `report-failure`), obecność klienta (`client/presence`) oraz kanały. Klient nigdy nie zna adresu
maszyny: cała komunikacja przechodzi przez bramę.

Usługa referencyjna w pliku `tests/cloud/support/fake-gateway.ts` implementuje całą umowę w pamięci i jest wykonywalnym
wzorcem zachowania. Testy w katalogu `tests/cloud` sprawdzają Code CLI względem tej usługi.

## 2. Konwencje wspólne

### 2.1. Adres, uwierzytelnienie i format

- Adres bazowy to `DANACO_CODE_CLI_CODE_API_URL` bez końcowego ukośnika; ścieżki zaczynają się od `/v1/code/`.
- Każde żądanie niesie nagłówek `Authorization: Bearer <token użytkownika>`. Tokenem jest klucz dostępu konta Danaco albo token dostępu z logowania urządzenia. Po odpowiedzi `401` klient odnawia token i powtarza żądanie jeden raz.
  Konto wynika z tokenu, a każdy zasób jest ograniczony do konta. Brak nagłówka albo nieznany token daje odpowiedź `401`.
- Maszyny Danaco uwierzytelniają się tym samym nagłówkiem. Brama rozpoznaje token maszyny i dopuszcza ścieżki
  `/v1/code/runners/*`, `/v1/code/sessions/{id}/remote` oraz `/v1/code/sessions/{id}/worker/*` wyłącznie dla sesji
  przydzielonych temu programowi wykonawczemu.
- Ciała żądań i odpowiedzi są obiektami JSON w kodowaniu UTF-8 (`Content-Type: application/json`). Nazwy pól mają
  postać `snake_case`. Czasy mają format RFC 3339 w UTC. Identyfikatory są tekstami z liter, cyfr, myślnika i
  podkreślenia o długości od 1 do 128 znaków.
- Klient wysyła nagłówek `User-Agent: danaco-code/<wersja>` i nie wysyła żadnych nagłówków specyficznych dla innych
  producentów.

### 2.2. Koperta błędu i kody odpowiedzi

Każda odpowiedź o kodzie `4xx` i `5xx` zwracana przez bramę ma kopertę błędu:

```json
{ "error": { "type": "not_found", "message": "Nie ma takiej sesji." } }
```

| Kod | `error.type` | Znaczenie |
|---|---|---|
| `400` | `invalid_request` | niepoprawne ciało albo parametr |
| `401` | `authentication_error` | brak tokenu albo token nieznany lub unieważniony |
| `403` | `permission_error` | zasób nie należy do konta albo maszyna nie ma przydziału |
| `404` | `not_found` | zasób nie istnieje |
| `409` | `conflict` | stan zasobu nie pozwala na operację (na przykład urządzenie jest poza siecią) |
| `410` | `session_closed` | sesja jest zamknięta i nie przyjmuje dalszej komunikacji |
| `429` | `rate_limit` | przekroczony limit żądań; nagłówek `Retry-After` podaje sekundy |
| `500` | `internal_error` | błąd bramy |

Reguła istotna dla klienta: odpowiedź `404`, `405`, `501`, `502`, `503` albo `504` **bez** koperty błędu jest
traktowana jako brak odpowiedzi bramy na ścieżkę umowy. Code CLI zgłasza wtedy użytkownikowi komunikat
`usługa niedostępna (do dokończenia): punkt bramy danaco-code <ścieżka>`. Dlatego każde `404` dla nieistniejącego zasobu musi
mieć kopertę z `type: "not_found"`, a ścieżki umowy nie mogą kończyć się odpowiedzią `404` bez koperty.

### 2.3. Długie odpytywanie

Parametr `wait_ms` (od 0 do 30000) w ścieżkach odpytywania oznacza, że brama może przytrzymać odpowiedź do tylu
milisekund, jeżeli nie ma jeszcze danych. Brama odpowiada natychmiast, gdy dane są dostępne, a po upływie czasu zwraca
pustą listę z aktualnym numerem. Klient ustawia limit czasu żądania na `wait_ms` plus dziesięć sekund.

## 3. Środowiska: `/v1/code/environments`

Obiekt środowiska (`Environment`):

```json
{
  "id": "env-linux",
  "kind": "danaco_cloud",
  "name": "Linux",
  "description": "Maszyna Linux",
  "machine": "linux",
  "state": "available",
  "is_default": true
}
```

| Pole | Wartości |
|---|---|
| `kind` | `danaco_cloud` (maszyna chmury Danaco) albo `device` (urządzenie użytkownika zarejestrowane w kanałach) |
| `machine` | `linux`, `windows`, `android`, `design_studio` albo `null` dla rodzaju `device` |
| `state` | `available`, `busy`, `unavailable` |
| `is_default` | prawda dla środowiska domyślnego konta |

### 3.1. `GET /v1/code/environments`

Odpowiedź `200`: `{ "data": [Environment], "default_environment_id": "env-linux" }`. Pole `default_environment_id` ma
wartość `null`, gdy konto nie ma środowiska domyślnego. Środowisko rodzaju `device` pojawia się po rejestracji kanału, a po
wyrejestrowaniu albo utracie kanału ma stan `unavailable`.

### 3.2. `GET /v1/code/environments/{id}`

Odpowiedź `200` z obiektem `Environment` albo `404` z kopertą błędu.

### 3.3. `PUT /v1/code/environments/default`

Żądanie: `{ "environment_id": "env-windows" }`. Odpowiedź `200`: `{ "default_environment_id": "env-windows" }`. Nieznane
środowisko daje `404` z kopertą. Identyfikator `default` jest zarezerwowany i nie może być identyfikatorem środowiska.

## 4. Sesje: `/v1/code/sessions`

Obiekt sesji (`Session`):

```json
{
  "id": "ses0001abcd",
  "environment_id": "env-linux",
  "environment_kind": "danaco_cloud",
  "title": "Naprawa testów",
  "status": "running",
  "created_at": "2026-11-21T10:00:00Z",
  "updated_at": "2026-11-21T10:00:05Z",
  "last_event_seq": 12
}
```

Stany sesji: `pending` (utworzona, czeka na maszynę albo urządzenie), `running` (tura w toku), `idle` (czeka na
wiadomość), `requires_action` (czeka na zatwierdzenie działania), `archived` (zakończona przez użytkownika), `failed`
(zakończona błędem). Każda zmiana stanu dopisuje zdarzenie `state` (sekcja 4.8).

### 4.1. `POST /v1/code/sessions`

Żądanie:

```json
{
  "environment_id": "env-linux",
  "client_id": "7b1c2c9e-0f4e-4e5a-9f4b-2a0f9b6a1d11",
  "prompt": "Napraw testy modułu płatności",
  "title": "Naprawa testów",
  "permission_mode": "default",
  "model": "model-x",
  "cwd": "/users/uzytkownik/projekt",
  "resume_local_session_id": "9d8c8d3a-4b1a-4d0c-8a7e-5a2d7f0c3b21"
}
```

Wymagane są `environment_id` i `client_id`. Pola `cwd` i `resume_local_session_id` mają sens tylko dla środowisk rodzaju
`device`; dla środowisk chmury brama je ignoruje. Odpowiedź `201` zawiera obiekt `Session` w stanie `pending`.

Skutki po stronie bramy:

1. Gdy podano `prompt`, brama dopisuje zdarzenie `input` z treścią i dodaje wiersz `user` jako pierwszy wiersz wejścia
   programu wykonawczego sesji (sekcja 4.9).
2. Dla środowiska rodzaju `danaco_cloud` brama przydziela sesję programowi wykonawczemu maszyny tego środowiska, który
   odpyta o przydziały (sekcja 5). Gdy żadna maszyna nie jest wolna, sesja pozostaje w stanie `pending`, aż maszyna się
   zwolni.
3. Dla środowiska rodzaju `device` brama dodaje do kolejki kanału polecenie `start_session` (sekcja 6.3). Gdy kanał jest
   poza siecią, brama odpowiada `409` z `type: "conflict"`.

### 4.2. `GET /v1/code/sessions`

Parametry: `limit` (domyślnie 20, najwyżej 100), `cursor`, `environment_id`. Odpowiedź `200`:
`{ "data": [Session], "next_cursor": null }`. Kolejność to od najnowszej sesji. Pole `next_cursor` ma wartość `null` na ostatniej
stronie.

### 4.3. `GET /v1/code/sessions/{id}`

Odpowiedź `200` z obiektem `Session` albo `404` z kopertą błędu.

### 4.4. `POST /v1/code/sessions/{id}/messages`

Żądanie: `{ "client_id": "…", "client_message_id": "…", "text": "Dalej" }`. Odpowiedź `200`:
`{ "message_id": "…", "deduplicated": false }`. Powtórzenie tego samego `client_message_id` w tej samej sesji jest
bezskuteczne i daje `deduplicated: true`. Skutki: zdarzenie `input` o ładunku
`{ "type": "user", "message": { "role": "user", "content": "Dalej" }, "client_id": "…" }` oraz wiersz wejścia programu
wykonawczego `{ "type": "user", "message": { "role": "user", "content": "Dalej" }, "parent_tool_use_id": null, "uuid": "<client_message_id>" }`.
Sesja zamknięta daje `410`.

### 4.5. `POST /v1/code/sessions/{id}/approvals`

Żądanie przekazuje decyzję użytkownika w odpowiedzi na żądanie uprawnienia zgłoszone zdarzeniem `output` typu
`control_request` z podtypem `can_use_tool`:

```json
{
  "client_id": "…",
  "request_id": "zadanie-1",
  "behavior": "allow",
  "updated_input": { "command": "ls" },
  "message": "Powód odmowy, gdy behavior ma wartość deny"
}
```

Odpowiedź `200`: `{ "delivered": true }`. Pole `delivered` ma wartość `false`, gdy żądanie o tym identyfikatorze nie
oczekuje już na odpowiedź (na przykład odpowiedział inny klient); klient traktuje to jako informację, nie jako błąd.
Skutki: wiersz wejścia programu wykonawczego

```json
{ "type": "control_response", "response": { "subtype": "success", "request_id": "zadanie-1",
  "response": { "behavior": "allow", "updatedInput": { "command": "ls" } } } }
```

(dla odmowy pole `response` ma postać `{ "behavior": "deny", "message": "…" }`) oraz zdarzenie `input` o ładunku
`{ "type": "approval", "request_id": "…", "behavior": "…", "client_id": "…" }`.

### 4.6. `POST /v1/code/sessions/{id}/interrupt`

Żądanie: `{ "client_id": "…" }`. Odpowiedź `200`: `{ "ok": true }`. Skutek: wiersz wejścia programu wykonawczego
`{ "type": "control_request", "request_id": "<nowy>", "request": { "subtype": "interrupt" } }`.

### 4.7. `POST /v1/code/sessions/{id}/archive`

Odpowiedź `200`: `{ "ok": true }`. Skutki: stan `archived`, zdarzenie `state`, wiersz wejścia programu wykonawczego
`{ "type": "control_request", "request_id": "<nowy>", "request": { "subtype": "end_session" } }`. Po dostarczeniu tego
wiersza ścieżka `worker/input` odpowiada `410`.

### 4.8. `GET /v1/code/sessions/{id}/events`

Parametry: `after` (numer zdarzenia, domyślnie 0), `wait_ms`, `limit` (najwyżej 500). Odpowiedź `200`:

```json
{
  "data": [
    { "seq": 1, "kind": "input", "payload": { "type": "user", "message": { "role": "user", "content": "Cześć" }, "client_id": "…" } },
    { "seq": 2, "kind": "output", "payload": { "type": "assistant", "message": { "role": "assistant", "content": [{ "type": "text", "text": "Dzień dobry" }] } } },
    { "seq": 3, "kind": "state", "payload": { "status": "idle" } }
  ],
  "last_seq": 3
}
```

Numer `seq` rośnie o jeden od wartości 1 w obrębie sesji i nie ma przerw. Rodzaje zdarzeń:

| `kind` | Ładunek |
|---|---|
| `output` | wiersz protokołu usługi zapisany przez proces sesji, przekazany bez zmian: `system`, `assistant`, `stream_event`, `result`, `control_request` (żądanie uprawnienia `can_use_tool`) i pozostałe |
| `input` | echo wejścia klienta: wiadomość (`type: "user"`) albo decyzja (`type: "approval"`), z polem `client_id` nadawcy |
| `state` | zmiana stanu sesji: `{ "status": "running" }`, `idle`, `requires_action`, `archived` albo `failed` |

Brama przechowuje zdarzenia co najmniej do zarchiwizowania sesji i przez trzydzieści dni po nim.

### 4.9. Wejście i wyjście programu wykonawczego sesji (`worker`)

Ścieżki dla programu wykonawczego maszyny albo urządzenia, który prowadzi sesję:

| Metoda i ścieżka | Żądanie | Odpowiedź |
|---|---|---|
| `POST /v1/code/sessions/{id}/worker/events` | `{ "events": [{ "payload": { …wiersz wyjścia… } }] }` | `{ "last_seq": 12 }`; każdy ładunek staje się zdarzeniem `output` |
| `GET /v1/code/sessions/{id}/worker/input?after=<seq>&wait_ms=<ms>` | brak | `{ "data": [{ "seq": 1, "row": { …wiersz wejścia… } }], "last_seq": 1 }` |
| `PUT /v1/code/sessions/{id}/worker` | `{ "worker_status": "running" }` | `{ "ok": true }` |
| `POST /v1/code/sessions/{id}/worker/heartbeat` | `{}` | `{ "ok": true }` |

Stan `worker_status` ma wartość `running`, `idle`, `requires_action` albo `stopped`. Brama odwzorowuje go na stan sesji:
`running`, `idle` i `requires_action` bez zmian, a `stopped` na `idle`, o ile sesja nie jest `archived` ani `failed`.
Wiersze wejścia (`row`) są wierszami protokołu usługi: `user`, `control_response` oraz `control_request` z podtypem
`interrupt` albo `end_session`. Numeracja `seq` wejścia jest niezależna od numeracji zdarzeń. Brak sygnału
`heartbeat` przez 60 sekund oznacza utratę programu wykonawczego: brama kończy przydział, a dla sesji chmury może
przydzielić ją ponownie z kolejnym numerem próby.

### 4.10. `POST /v1/code/sessions/{id}/client/presence`

Żądanie zgłoszenia obecności: `{ "client_id": "…", "kind": "terminal", "connected_at": "2026-11-21T10:00:00Z" }`. Żądanie
wycofania obecności: `{ "client_id": "…", "clear": true }`. Odpowiedź `200`: `{ "ok": true }`. Klient powtarza zgłoszenie co
30 sekund, a brama uznaje klienta za nieobecnego po 90 sekundach bez zgłoszenia. Pole `kind` ma wartość `terminal`, `phone`,
`desktop` albo inny krótki tekst.

### 4.11. `GET /v1/code/sessions/{id}/remote`

Konfiguracja sesji pobierana przez program wykonawczy albo urządzenie przed uruchomieniem procesu sesji:

```json
{
  "session_id": "ses0001abcd",
  "environment_id": "env-linux",
  "permission_mode": "default",
  "model": "model-x",
  "cwd": "/users/uzytkownik/projekt",
  "resume_local_session_id": "9d8c8d3a-4b1a-4d0c-8a7e-5a2d7f0c3b21",
  "environment_variables": { "NAZWA": "wartość" }
}
```

Pola `permission_mode`, `model`, `cwd` i `resume_local_session_id` są opcjonalne, a `environment_variables` jest obiektem
tekstów, który może być pusty.

### 4.12. `GET /v1/code/sessions/{id}/teleport`

Migawka sesji w chmurze potrzebna do przeniesienia jej na urządzenie (`--teleport`, `/teleport`):

```json
{
  "session_id": "ses0001abcd",
  "title": "Naprawa testów",
  "cwd": "/projekt",
  "branch": "main",
  "model": "model-x",
  "messages": [
    { "role": "user", "content": "Co robi moduł płatności?" },
    { "role": "assistant", "content": [{ "type": "text", "text": "Moduł płatności rozlicza zamówienia." }] }
  ]
}
```

Pole `messages` jest rozmową odtworzoną ze zdarzeń sesji. Treść wiadomości jest tekstem albo listą bloków w formacie
wiadomości modelu (`text`, `tool_use`, `tool_result`). Pola `cwd`, `branch` i `model` są opcjonalne.

### 4.13. `GET /v1/code/sessions/watch` (zarezerwowane dla klienta na telefon)

Strumień zdarzeń serwera (`text/event-stream`) ze zmianami stanu sesji konta, przeznaczony dla listy sesji w aplikacji na
telefon. Code CLI nie korzysta z tej ścieżki. Brama implementuje ją razem z klientem na telefon (pozycja „do
dokończenia”).

## 5. Programy wykonawcze: `/v1/code/runners`

Program wykonawczy uruchamia Danaco na maszynie poleceniem `danaco-code runner`. Program sam rejestruje się w bramie i
pobiera sesje do obsłużenia, a klient nie zna adresu maszyny.

### 5.1. `POST /v1/code/runners/register`

```json
{
  "name": "maszyna-linux-7",
  "platform": "linux",
  "arch": "x64",
  "version": "1.1.0",
  "capabilities": ["service-protocol", "workspace-per-session"],
  "max_sessions": 1,
  "environment_id": "env-linux"
}
```

Pole `environment_id` jest opcjonalne; bez niego brama przypisuje program do środowiska maszyny na podstawie tokenu.
Odpowiedź `200`: `{ "runner_id": "run0001abcd", "environment_id": "env-linux", "poll_wait_ms": 20000 }`.

### 5.2. `POST /v1/code/runners/{runner_id}/poll`

Żądanie: `{ "available_capacity": 1, "wait_ms": 20000 }`. Odpowiedź `200`:
`{ "assignments": [{ "session_id": "ses0001abcd", "attempt": 1 }] }`. Brama przydziela wyłącznie sesje środowiska maszyny,
nie więcej niż `available_capacity`, i nie przydziela tej samej sesji dwa razy, dopóki przydział nie zostanie zwolniony,
zgłoszony jako błędny albo nie wygaśnie. Sesja w stanie `archived` nie jest przydzielana. Pusta lista oznacza brak pracy.

### 5.3. `POST /v1/code/runners/{runner_id}/sessions/{session_id}/release`

Żądanie: `{ "outcome": "completed", "exit_code": 0 }`, gdzie `outcome` ma wartość `completed`, `stopped` albo `failed`.
Odpowiedź `200`: `{ "released": true, "reset": true }`. Wartość `reset: true` nakazuje maszynie powrót do stanu
początkowego: program wyrejestrowuje się i kończy pracę kodem zero, a infrastruktura Danaco odtwarza maszynę. Brama
zwraca `reset: true` po każdej sesji na maszynach Danaco, bo maszyna po zakończeniu sesji wraca do stanu początkowego.

### 5.4. `POST /v1/code/runners/{runner_id}/sessions/{session_id}/report-failure`

Żądanie: `{ "reason": "tekst do 512 znaków", "failure_kind": "setup" }`, gdzie `failure_kind` ma wartość `setup` (nie udało
się uruchomić procesu sesji), `crash` (proces zakończył się błędem) albo `timeout` (utracono łączność z bramą). Odpowiedź
`200`: `{ "retry": false }`. Wartość `retry: true` oznacza, że brama przydzieli sesję ponownie; w przeciwnym razie sesja
przechodzi w stan `failed`.

### 5.5. `POST /v1/code/runners/{runner_id}/deregister`

Żądanie: `{ "reason": "shutdown" }`, gdzie `reason` ma wartość `shutdown` albo `reset`. Odpowiedź `200`: `{ "ok": true }`.
Powtórzenie wyrejestrowania jest bezskuteczne i również daje `200`.

## 6. Kanały urządzeń: `/v1/code/channels`

Kanał to urządzenie użytkownika zarejestrowane pod kontem, które przyjmuje sesje uruchamiane i sterowane zdalnie z
telefonu (`danaco-code remote-control`, `--remote-control`, `/remote-control`).

### 6.1. `POST /v1/code/channels`

```json
{
  "name": "laptop-biuro",
  "kind": "device",
  "platform": "linux",
  "arch": "x64",
  "hostname": "laptop",
  "version": "1.1.0",
  "capabilities": ["start_session", "resume_session", "stop_session", "approvals", "presence"],
  "local_sessions": [
    { "local_session_id": "9d8c8d3a-…", "title": "Naprawa testów", "cwd": "/projekt", "updated_at": "2026-11-21T10:00:00.000Z" }
  ]
}
```

Rejestracja jest idempotentna względem nazwy w koncie: ta sama nazwa zwraca ten sam kanał. Odpowiedź `201` dla nowego
kanału i `200` dla istniejącego: `{ "channel_id": "chn0001abcd", "environment_id": "dev0002abcd", "poll_wait_ms": 20000 }`.
Brama tworzy dla kanału środowisko rodzaju `device` o nazwie kanału (sekcja 3) i ustawia stan kanału na `online`. Pole
`local_sessions` zawiera do dwudziestu sesji lokalnych, które telefon może przejąć.

### 6.2. `GET /v1/code/channels`

Odpowiedź `200`:
`{ "data": [{ "id": "chn0001abcd", "name": "laptop-biuro", "state": "online", "platform": "linux", "last_seen_at": "…", "environment_id": "dev0002abcd" }] }`.
Element może zawierać dodatkowe pole `local_sessions` w formacie z sekcji 6.1; Code CLI go nie wymaga.

### 6.3. `POST /v1/code/channels/{id}/poll`

Żądanie: `{ "available_capacity": 4, "wait_ms": 20000, "local_sessions": [ … ] }`. Pole `local_sessions` występuje tylko
wtedy, gdy lista sesji lokalnych urządzenia zmieniła się. Odpowiedź `200`: `{ "commands": [ … ] }`. Odpytanie podtrzymuje
kanał: brak odpytania przez 90 sekund zmienia stan kanału na `offline`, a środowisko na `unavailable`. Polecenie ma postać:

```json
{
  "id": "cmd0003abcd",
  "type": "start_session",
  "session_id": "ses0004abcd",
  "cwd": "/users/uzytkownik/projekt",
  "model": "model-x",
  "permission_mode": "default",
  "resume_local_session_id": "9d8c8d3a-…"
}
```

| `type` | Znaczenie |
|---|---|
| `start_session` | uruchom proces sesji dla sesji bramy `session_id`; pole `resume_local_session_id` przejmuje trwającą sesję lokalną, a jej brak tworzy nową |
| `stop_session` | zatrzymaj proces sesji bramy `session_id` |

Brama dostarcza polecenie ponownie, dopóki urządzenie go nie potwierdzi, ale nie więcej niż trzy razy.

### 6.4. `POST /v1/code/channels/{id}/commands/{command_id}/ack`

Żądanie: `{ "status": "accepted" }` albo `{ "status": "refused", "reason": "…" }` albo `{ "status": "failed", "reason": "…" }`.
Odpowiedź `200`: `{ "ok": true }`. Status `accepted` kończy dostarczanie polecenia, a `refused` i `failed` przenoszą sesję w stan
`failed` z podanym powodem.

### 6.5. `DELETE /v1/code/channels/{id}`

Odpowiedź `200`: `{ "ok": true }`. Brama ustawia stan kanału na `offline`, a środowisko urządzenia na `unavailable`.

## 7. Telefon jako klient bramy

Klient na telefon używa tych samych ścieżek co terminal: `GET /v1/code/environments` do wyboru urządzenia,
`POST /v1/code/sessions` do uruchomienia nowej sesji na urządzeniu (z opcjonalnymi `cwd` i
`resume_local_session_id` do przejęcia sesji lokalnej), `GET /v1/code/sessions/{id}/events` do odbioru zdarzeń oraz
`messages`, `approvals`, `interrupt`, `archive` i `client/presence` do sterowania. Przejęcie trwającej sesji lokalnej to
utworzenie sesji ze wskazaniem `resume_local_session_id`; urządzenie wznawia sesję lokalną w procesie potomnym i zwalnia
wcześniejsze powiązanie tej sesji lokalnej z inną sesją bramy.

## 8. Lista kontrolna implementacji bramy

1. Każde żądanie wymaga tokenu użytkownika i jest ograniczone do konta tokenu.
2. Każda odpowiedź `4xx` i `5xx` ma kopertę błędu; nieistniejący zasób daje `404` z `type: "not_found"`.
3. Długie odpytywanie (`wait_ms`) działa dla `events`, `worker/input`, `runners/{id}/poll` i `channels/{id}/poll`.
4. Numeracja zdarzeń sesji jest ciągła od 1, a numeracja wejścia programu wykonawczego jest niezależna.
5. Wiadomości są idempotentne względem `client_message_id`.
6. Po `release` brama zwraca `reset: true` dla maszyn Danaco.
7. Środowisko domyślne konta jest zwracane w liście środowisk i ustawiane żądaniem `PUT`.
8. Urządzenie jest widoczne jako środowisko rodzaju `device` tylko przy stanie kanału `online`.
9. Ścieżki `sessions/watch` oraz rozszerzone pole `local_sessions` listy kanałów należą do klienta na telefon.

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
