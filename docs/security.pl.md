[← Danaco Code CLI](../README.pl.md) · [English](security.md)

# Bezpieczeństwo

Agent zmienia pliki i uruchamia polecenia, dlatego każde wywołanie przechodzi przez uprawnienia, które ustalasz.

| | |
|---|---|
| **Uprawnienia** | Sześć trybów i reguły dla pojedynczych narzędzi. `--disallowed-tools Write,Edit` nie pozwala agentowi zmieniać plików. |
| **Zaufane katalogi** | Ustawienia projektu zawsze mogą zaostrzyć uprawnienia, ale poszerzyć je mogą tylko w katalogu, któremu ufasz. |
| **Poświadczenia** | Tokeny są w magazynie kluczy systemu albo w zaszyfrowanym pliku. `danaco status` pokazuje ich źródło, nigdy wartość. |
| **Telemetria** | Domyślnie wyłączona. |

Pełny opis: [code.danaco-group.pl/pl/quality/security](https://code.danaco-group.pl/pl/quality/security/)

Podatności zgłasza się poufnie: zobacz [politykę bezpieczeństwa](../SECURITY.md).
