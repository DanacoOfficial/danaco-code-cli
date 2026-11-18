# Danaco Code

Agentowe środowisko programistyczne nowej generacji.

- Producent: Danaco Official (Danaco Holding Group Sp. z o.o.)
- Model: Danaco Agent [danaco-agent-5-0]
- SDK: Danaco Agent SDK · Powłoka: Danaco Code CLI
- Wydania: Linux, Windows x64
- Wersja: 1.1.0

## Zasady
- Konfiguracja wyłącznie w przestrzeni `DANACO_*`; nagłówki `anthropic-*` występują tylko w wywołaniu upstreamu.
- Przydział modeli przez skróty na bramie `127.0.0.1:18480`.
- Potok API i uwierzytelnianie auth-tokenem: niezmiennik. Jedyne ulepszenie potoku to inteligentny podział cache (T0/T1/T2).

## Uruchomienie
    bun src/cli.ts --version
