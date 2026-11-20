# Podkatalog weryfikatora programu SubAssist

| | |
|---|---|
| **Klucz programu** | `sub-assist` |
| **Katalog** | `native/sub-assist/verifier` (`index.ts` definiuje narzędzie `SubverAssist`; do tablicy `tools` dołącza je `native/sub-assist/index.ts`) |
| **Licencja** | `native/sub-assist/verifier/LICENSE` (narzędzie `SubverAssist`) |
| **Rola** | asystent weryfikator Operatora: strażnik wyniku oceniający zakończoną turę agenta głównego; porównuje raport końcowy z faktami tury i interweniuje wyłącznie ze wskazaniem podstawy |
| **Pliki sterujące** | `native/sub-assist/verifier/prompts/subver-assist.md`, `native/sub-assist/verifier/skills/subver-assist/SKILL.md` |
| **Reguły stałe roli** | `rule-unproven-claim`, `rule-test-mismatch`, `rule-report-mismatch`, `rule-side-content`, `rule-operator-decision`, `rule-assistant-state` (wykaz `FIXED_RULES` w `native/sub-assist/guard/basis.ts`) |
| **Dokumentacja** | `native/sub-assist/verifier/README.md`, `native/sub-assist/README.md` |

## Narzędzia

| Narzędzie | Opis |
|---|---|
| `SubverAssist` | Okno boczne asystenta weryfikatora: tryb pracy, oceny, interwencje, werdykty tur, karta dowodowa, żądanie ponownej weryfikacji. Każde polecenie wymaga roli Operatora. |
