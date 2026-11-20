<!-- Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official -->
<!-- (c) 2026 Danaco Official. All rights reserved. Danaco Code 1.1.0 -->

# Danaco Code — architektura docelowa silnika

Silnik to **danaco-code**: jeden przenośny plik instalacyjny (`danaco-code.exe` i odpowiedniki per-OS), uruchamialny na **dowolnej maszynie**, **niezależny od hosta**, adaptujący się do środowiska uruchomienia. Dokument jest kanonicznym źródłem prawdy dla przebudowy do samowystarczalności. Model opisują trzy **prostopadłe** osie — niezależne i zestawialne w każdej kombinacji.

## Oś 1 — Ścieżka modelu (zawsze przez bramę)

Silnik nigdy nie trzyma tokenów modelu i nigdy nie łączy się z wagami bezpośrednio.

```
WAGI MODELU  <->  DANACO GATEWAY  <->  DANACO-CODE (silnik)
```

- **Silnik ↔ Danaco Gateway:** silnik uwierzytelnia się **jako użytkownik Danaco** przed bramą. To jedyne poświadczenie, jakie silnik posiada w sprawie modelu. Adres bramy jest **konfigurowalny i zdalny** (`DANACO_*`), bez lokalnego domyślnego `127.0.0.1`.
- **Danaco Gateway ↔ Wagi modelu:** brama to **osobny, zdalny mini-serwer** (osobny komponent, nie część tego repo). Trzyma **u siebie** tokeny modelu, pulę kont i rotację, i sama uwierzytelnia się przed modelem.
- Przepływ w górę: `użytkownik -> silnik -> (płaszczyzna wykonania) -> Danaco Gateway -> wagi modelu`. W dół analogicznie, odwrotnie.

### Konsekwencja dla kodu silnika
Machineria tokenów modelu **wychodzi z silnika** do mini-serwera bramy. W repo silnika do usunięcia/przeniesienia: `src/gateway/pool.ts` (AccountPool), `src/gateway/rotation.ts`, `src/gateway/oauth-login.ts`, `src/gateway/engine-gateway.ts` oraz rejestr kont. W silniku zostaje wyłącznie: uwierzytelnienie użytkownika Danaco do bramy (zredukowany `src/auth`) i konfigurowalny adres bramy w `src/sdk/transport.ts` (`baseUrl` = adres bramy).

### Uwierzytelnianie użytkownika Danaco

Uwierzytelnianie Code CLI przed bramą i uwierzytelnianie bramy przed dostawcą modelu to dwie odrębne warstwy o odrębnych regułach. Poniższe zasady dotyczą wyłącznie warstwy Code CLI → brama.

- **Tożsamość.** Tożsamością jest zawsze konto użytkownika Danaco identyfikowane przez UID w katalogu kont (FreeIPA, z sekretami w OpenBao). Konto jest wspólnym mianownikiem wszystkich kanałów dostępu; instalacja Code CLI nie jest tożsamością.
- **Usługi przeglądarkowe.** Użytkownik loguje się na konto w zwykły sposób i otrzymuje sesję powiązaną z UID.
- **Code CLI, automatyzacja i instancje zdalne.** Code CLI uwierzytelnia się kluczem dostępu wydanym dla konta (UID). Klucz nie ma daty ważności. Konto może mieć wiele kluczy, każdy z opisem i z możliwością osobnego unieważnienia. Code CLI otrzymuje klucz jednorazowo (zmienna konfiguracji, plik, systemowy magazyn kluczy albo OpenBao na serwerach Danaco) i działa bez logowania interaktywnego i bez odświeżania. Klucz jest przesyłany wyłącznie w nagłówku `Authorization: Bearer`. Brama przechowuje tylko skrót klucza i odwzorowuje klucz na UID.
- **Uprawnienie konta.** Brama sprawdza uprawnienie konta przy każdym żądaniu. Konta Danaco mają dostęp bez limitu i bezterminowy. Konta klientów mają dostęp do wyczerpania wykupionego limitu; po jego wyczerpaniu brama zwraca jawną odmowę z powodem, a po doładowaniu dostęp wraca bez wydawania nowego klucza. Zablokowanie konta albo unieważnienie klucza działa natychmiast.
- **Zużycie.** Zużycie i limity są liczone per UID, niezależnie od klucza i kanału, którym przyszło żądanie.
- **Logowanie interaktywne** nie jest wymagane w żadnym scenariuszu, ponieważ przerwałoby dostęp kont automatycznych i instancji uruchomionych bez nadzoru.

## Oś 2 — Płaszczyzna wykonania (gdzie dzieje się praca)

Wybierana per sesja; niezależna od osi 1 (droga do wag i tak prowadzi przez bramę).

1. **Lokalnie** — na hoście, na którym zainstalowano silnik; praca na zasobach lokalnych.
2. **VM budowane lokalnie** — silnik stawia pełny kontener-VM na hoście silnika z zasobów lokalnych: Linux / Windows / Android / Design-Studio (wzorzec = obrazy maszyn Danaco). Forma lokalna, odwiązana od nexusa.
3. **Zewnętrzne hosty SSH** — praca na dowolnym hoście wskazanym przez użytkownika przez SSH, w tym **kaskada**: silnik -> SSH -> kolejny silnik (auto-provisioning silnika na świeży host przy otwarciu sesji).
4. **Danaco-environments** — praca w chmurowych maszynach Danaco (cztery oddzielne chmury: Linux / Windows / Android / Design-Studio), połączenie zdalne do puli maszyn Danaco.

Formy 2 i 4 współistnieją (nie „albo-albo"): to samo środowisko dostępne albo jako budowa lokalna, albo jako chmura Danaco; wybór per wywołanie.

## Oś 3 — Płaszczyzna narzędzi (czym agent działa)

1. **Natywne narzędzia wbudowane w silnik** — `src/tools/native/` (pliki, powłoka, git, web, lsp, vm, sesja, zadania, media, safety, verify…). Zawsze dostępne, bez zależności zewnętrznych.
2. **Danaco-MCP: danaco-programs** — most MCP `src/programs/` (connectors, builtin-servers, transport ws/stdio, discovery) do ponad 1200 wyspecjalizowanych programów Danaco, udostępnianych na żądanie.

Obie płaszczyzny czynne równolegle; agent używa narzędzia natywnego albo programu Danaco przez MCP, zależnie od zadania.

## Zasady przekrojowe

- **Host-independence:** zero zaszytych ścieżek `/danaco-nexus`, zero założeń `hostname==nexus`, zero listy serwerów Danaco jako wymogu. Domyślne ścieżki neutralne per-OS (katalogi użytkownika Windows/macOS/Linux).
- **Zero stałych w kodzie:** wszystkie wartości z konfiguracji `DANACO_*`; domyślne neutralne, nie serwerowe.
- **Warstwa serwerowa opcjonalna:** guardy/hooki i katalog programów natywnych w profilu „server" vs „standalone"; degradacja łagodna, gdy infrastruktury Danaco nie ma.
- **Jedna instalka, dowolna maszyna:** po kompilacji jeden plik wykonywalny instaluje się i działa bez zakładania lokalnej infrastruktury Danaco.

## Mapa obszarów przebudowy (do backlogu)

| Obszar | Oś | Stan dziś | Cel |
|---|---|---|---|
| Brama jako zdalny mini-serwer + auth użytkownika | 1 | `src/gateway` wbudowana, tokeny/pula/rotacja w silniku | tokeny/rotacja w bramie; silnik tylko auth użytkownika Danaco + adres bramy |
| Host-independence | przekrojowe | 36+ twardych `/danaco-nexus`, `hostname==nexus` | ścieżki neutralne per-OS, profile server/standalone |
| VM dwie formy | 2+4 | jeden lokalny klient spięty z nexusem | backend lokalny (zasoby hosta) + chmura Danaco ×4, wybór per wywołanie |
| Zdalne wykonanie + provisioning | 2 | `remote` to zaślepka (DANACO_AGENT_REMOTE_ENABLE=false) | realny backend zdalny + self-bootstrap na świeży host |
| SSH jako cel + kaskada | 2 | brak transportu SSH | wykonanie przez SSH, kaskada silników |
| Obserwowalność/telemetria | przekrojowe | brak sektora `src/telemetry` | metryki/traces/eksport, spięcie z cost-ledger |
| Crypto/podpisy | przekrojowe | brak sektora `src/crypto` | weryfikacja/podpisywanie, keychain per-OS |
| Brakujące narzędzia | 3 | brak SendFile/lifecycle/RemoteTrigger | implementacja w `src/tools` |

## Zasada nadrzędna — narzędzia wbudowane zawsze działają

Każde narzędzie wbudowane w silnik (`src/tools/native/*` oraz pozostałe narzędzia natywne) jest **zawsze dostępne i zawsze działa**, dla każdego użytkownika, na każdej maszynie, niezależnie od środowiska uruchomienia. **Żadnego cichego wyłączania** żadnego wbudowanego narzędzia.

Konsekwencje:
- Silnik jest **w pełni samowystarczalny**: wszystko, czego potrzebuje dowolne wbudowane narzędzie (biblioteki natywne `pdfium`, `sherpa-onnx-node`, `node-av-lgpl`, `tesseract.js` oraz każda inna zależność narzędzia), jest **osadzone w skompilowanym artefakcie** — nie doładowywane z systemu hosta i nie degradowane przy braku.
- Kod natywny jest specyficzny per OS/arch, więc powstaje **jeden samowystarczalny artefakt na platformę** (Windows x64, Linux x64, macOS x64 i arm64); każdy zawiera komplet narzędzi natywnych w środku. Nie ma jednego pliku natywnego dla wszystkich systemów naraz — jest jeden kompletny instalator na system.
- `host-capabilities.ts` (probe zdolności hosta) **nie służy do wyłączania narzędzi**. Dotyczy wyłącznie płaszczyzny wykonania (Oś 2): czy host uciągnie lokalną VM, czy jest cel SSH. Braki środowiska pracy rozwiązuje warstwa provisioningu, nigdy przez odebranie użytkownikowi wbudowanego narzędzia.
- Strategia „leniwe ładowanie z łagodną degradacją" dla zależności natywnych jest **wycofana**. Zastępuje ją „osadź natywne binaria per platforma do skompilowanego exe, tak by narzędzia zawsze działały".

### Doprecyzowanie — lekka instalka plus provisioning komponentów

„Zawsze działa" nie oznacza osadzenia wszystkiego w jednym pliku. Instalka Code CLI jest **lekka** (rząd ~150 MB), nie monolit kilku GB. Logika i lekkie zależności są w artefakcie per platforma; **ciężkie komponenty** (modele trybu głosowego, STT, OCR, translacji) **nie są osadzane** — instaluje je **osobny provisioning komponentów**: po instalacji (lub przy pierwszym użyciu) pobiera je **równolegle** z podpisanego źródła HTTPS do katalogu danych per-OS.

Zasada bez zmian: **żadnego cichego wyłączania**. Brak komponentu skutkuje jego **doinstalowaniem**, nie degradacją narzędzia. Różnica wobec odrzuconej strategii: nie „brak → wyłącz", tylko „brak → pobierz i zainstaluj → narzędzie działa". Provisioning komponentów to osobny podsystem (powiązany z kanałem dystrybucji/self-update i hostingiem katalogu zasobów), budowany w późniejszej fali.

### Korekta — pełna logika w artefakcie, obligatoryjny provisioning przy instalacji

Doprecyzowanie: artefakt Code CLI nie jest „okrojony". **Cała logika i wszystkie narzędzia są kompletne w artefakcie per platforma.** Mały jest tylko plik instalacyjny do pobrania — bo nie niesie dużych komponentów (bibliotek, modeli) inline.

Dociąganie komponentów jest **obligatoryjne i następuje w trakcie instalacji**, nie opcjonalnie i nie „przy pierwszym użyciu". W ramach swojej instalacji Code CLI **obowiązkowo dociąga wszystkie komponenty niezbędne do działania wszystkich narzędzi**, które niesie jego logika (równolegle, z podpisanego źródła, do katalogu danych per-OS). Po zakończeniu instalacji stan jest kompletny: każde narzędzie działa. „Zawsze działa" = gwarancja przez obowiązkowy provisioning przy instalacji, nigdy przez degradację ani opcjonalność.
