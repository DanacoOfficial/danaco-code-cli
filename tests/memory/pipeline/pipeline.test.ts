// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Test potoku pamięci i kompakcji: sesja Code CLI wysyła żądania do zaślepki bramy, która rejestruje
// prompt systemowy, wiadomości i `usage`. Testy `todo` są kryteriami odbioru agentów wdrożenia A–D
// z dokumentu /danaco-nexus/danaco-projects/danaco-code/docs/memory/memory-compaction-wiring.md;
// bloki agentów rozdzielają testy bazowe, aby usuwanie bloków w równoległych gałęziach nie kolidowało.

import { afterEach, expect, test } from "bun:test";
import { promptTooLong, startPipelineSession, systemText } from "./gateway-stub.ts";
import type { PipelineSession } from "./gateway-stub.ts";

let session: PipelineSession | undefined;

afterEach(async () => {
  await session?.close();
  session = undefined;
});

test("zaślepka rejestruje żądanie sesji z instrukcjami projektu w prompcie systemowym i usage w dzienniku", async () => {
  session = await startPipelineSession(
    () => ({ kind: "stream", blocks: [{ type: "text", text: "gotowe" }], startUsage: { input_tokens: 1200, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, deltaUsage: { output_tokens: 5 } }),
    { project: { "DANACO.md": "Zasada projektu: odpowiadaj krótko." } },
  );
  const result = await session.engine.send("pierwsza wiadomość", {}, new AbortController().signal);
  expect(result.end).toBe("completed");
  expect(session.gateway.requests).toHaveLength(1);
  expect(systemText(session.gateway.requests[0]!.body)).toContain("Zasada projektu: odpowiadaj krótko.");
  const settled = session.journal().filter((event) => event["type"] === "usage.settled");
  expect(settled).toHaveLength(1);
  const usage = (settled[0]!["payload"] as { usage: Record<string, unknown> }).usage;
  expect(usage["input_tokens"]).toBe(1200);
  expect(usage["output_tokens"]).toBe(5);
});

test.todo("A1 load: User z HOME sesji, Project, AGENTS.md, rules i Local w kolejności Managed, User, katalogi od korzenia do cwd");
test.todo("A2 load: DANACO.md i rules warstwy polityki oraz pole danacoMd jako <managed-settings> typu Managed bez wykluczeń");
test.todo("A3 load: zmiana DANACO.md między turami daje nowy prompt systemowy i InstructionsLoaded z load_reason file_changed");
test.todo("A4 load: efekty setCwd i addDir przeładowują łańcuch z cwd_changed i directory_added oraz hookami CwdChanged i DirectoryAdded");
test.todo("A5 load: narzędzie na ścieżce w podkatalogu dołącza zagnieżdżony DANACO.md i regułę warunkową raz, z nested_traversal i path_glob_match");
test.todo("A6 load: limit pliku max(40000, okno x 0,05 x 4) i sumy max(120000, limit) daje komunikat Operatora i zdarzenie dziennika");
test.todo("A7 load: memory.instructions_loaded w dzienniku i hook InstructionsLoaded z polami pierwowzoru dla każdego pliku");
test.todo("A8 load: instructions.segments() dzieli pliki na T0, T1, T2, a prompt systemowy niesie je w tej kolejności");
test.todo("A9 load: MEMORY.md z DANACO_MEMORY_DIR jako AutoMem T2 obcięty do 200 wierszy i 25000 bajtów; AUTO_ENABLED=false wyłącza");
test.todo("A10 load: /memory w terminalu i usłudze wymienia wczytane pliki instrukcji");

test("zaślepka hooków zapisuje hook Stop zakończonej tury", async () => {
  session = await startPipelineSession(() => undefined);
  await session.engine.send("wiadomość", {}, new AbortController().signal);
  expect(session.hookCalls.map((call) => call.target)).toContain("Stop");
});

test.todo("B1 auto: sekcja # auto memory w prompcie w trybie on, brak sekcji i indeksu w trybach paused i off");
test.todo("B2 auto: zakresy project, user i session zapisują odpowiednio do katalogu projektu, katalogu użytkownika i tylko do magazynu");
test.todo("B3 auto: wyciąg po turze biegnie w tle z prefiksem tury, zapisuje plik tematyczny i wskaźnik w MEMORY.md, send nie czeka");
test.todo("B4 auto: koalescencja wyciągów, pominięcie po bezpośrednim zapisie i DANACO_MEMORY_EXTRACT_EVERY_TURNS");
test.todo("B5 auto: lint zapisu odrzuca znaki niewidoczne i znaczniki uprzęży, wyciąg w tle je usuwa, zdarzenie memory.write_lint");
test.todo("B6 auto: /memory add, forget, on, off, pause, resume przez memory-store w terminalu i usłudze z przeładowaniem instrukcji");
test.todo("B7 auto: /init jest poleceniem promptowym, a utworzony DANACO.md wchodzi do instrukcji następnej tury");
test.todo("B8 auto: ustawienie MEMORY.AUTO_ENABLED=false w danaco.settings.json i zmienna wyłączają pamięć automatyczną i wyciąg");

test("błąd 400 bez rozpoznanej przyczyny kończy turę po jednym żądaniu", async () => {
  session = await startPipelineSession(() => ({ kind: "error", status: 400, message: "messages: invalid request shape" }));
  const sent = session.engine.send("wiadomość", {}, new AbortController().signal);
  await expect(sent).rejects.toThrow(/400/);
  expect(session.gateway.requests).toHaveLength(1);
});

test.todo("C1 core: próg okno efektywne minus 13000 z okna modelu, AUTO_COMPACT_WINDOW i AUTO_COMPACT_PCT; kompakcja tylko nad progiem");
test.todo("C2 core: sprawdzenie progu przed każdym żądaniem tury, także w turze z narzędziami");
test.todo("C3 core: AUTO_COMPACT_ENABLED=false i COMPACT_ENABLED=false; poziom blocked kończy turę bez żądania z powodem blocking_limit");
test.todo("C4 core: żądanie streszczenia z systemem i tools tury, prompt pierwowzoru, odrzucenie odpowiedzi bez bloku summary");
test.todo("C5 core: zachowana ostatnia runda API z notą i przywrócone do 5 ostatnio czytanych plików w budżecie 5000 i 50000 tokenów");
test.todo("C6 core: częściowa kompakcja from i up_to przez engine.compact z preservedSegment i zdarzeniem partial_failed");
test.todo("C7 core: prompt is too long w streszczeniu odcina najstarsze rundy i ponawia do 3 razy, potem Conversation too long");
test.todo("C8 core: prompt is too long w żądaniu tury daje jedną kompakcję reaktywną i ponowienie tury");
test.todo("C9 core: wstępnie policzona kompakcja w tle po progu przygotowania i jej użycie po progu kompakcji");
test.todo("C10 core: wyłącznik szybkiego zapełnienia po 3 kompakcjach w mniej niż 3 tury i wyłącznik 3 niepowodzeń");
test.todo("C11 core: kolejność PreCompact, streszczenie, PostCompact, SessionStart compact; odmowa blokuje; session.compact zastępuje");
test.todo("C12 core: compact_boundary z metadanymi w wyniku, w terminalu, w wierszu usługi i w dzienniku context.compacted");
test.todo("C13 core: engine.compact z instrukcjami wykonuje kompakcję ręczną w kolejce tur");

test("odpowiedź prompt is too long ma treść rozpoznawaną wyrażeniem pierwowzoru", () => {
  const reply = promptTooLong(210000, 200000);
  const match = /prompt is too long[^0-9]*(\d+)\s*tokens?\s*>\s*(\d+)/i.exec(reply.message);
  expect(reply.status).toBe(400);
  expect(match?.slice(1, 3)).toEqual(["210000", "200000"]);
});

test.todo("D1 context: okna i limity wyjścia rodzin modeli Code CLI bez katalogu modeli zgodne z tabelą pierwowzoru");
test.todo("D2 context: jedno źródło okna modelu loadModelCatalog dla instrukcji, kompakcji i usługi");
test.todo("D3 context: /context i get_context_usage z poziomami ok, warn, compact, blocked i wskaźnikiem do autokompakcji");
test.todo("D4 context: /compact w terminalu i usłudze wykonuje kompakcję ręczną z wierszem compact_boundary trigger manual");
test.todo("D5 context: /autocompact ustawia okno autokompakcji sesji w obu trybach, a zmienna środowiska ma pierwszeństwo");
test.todo("D6 context: po bezczynności powyżej 3900 s żądanie niesie context_management clear_tool_uses_20250919 i betę");
test.todo("D7 context: odrzucenie strategii przez model albo pola przez API wyłącza context_management i ponawia żądanie");
test.todo("D8 context: mikrokompakcja czasowa zastępuje stare wyniki narzędzi przy oszczędności co najmniej 20000 tokenów");
test.todo("D9 context: executor.compacted z narzędziami zachowanych wiadomości, preCompactDiscoveredTools i liczba pominiętych");
test.todo("D10 context: reakcje po kompakcji w jednym miejscu, w tym ponowne pliki zagnieżdżone z load_reason compact");
