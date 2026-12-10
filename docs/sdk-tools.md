<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/sdk-tools.md -->
<!-- Responsibility:   Opisuje pętlę narzędzi SDK (`toolRunner`, `defineTool`) oraz liczenie tokenów żądania (`countTokens`). -->
<!-- Dependencies:     brak -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Narzędzia i liczenie tokenów w SDK

## Pętla narzędzi

Moduł `packages/sdk/src/tool-runner.ts` wykonuje rozmowę z narzędziami bez ręcznej pętli. Narzędzie definiuje funkcja
`defineTool` z polami definicji (`name`, `description`, `input_schema`) i funkcją `run(input, context)`.

```ts
import { defineTool } from "@danaco-code-cli/sdk/tool-runner.ts";

const weather = defineTool<{ city: string }>({
  name: "get_weather",
  description: "Weather for a city",
  input_schema: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
  run: (input) => `sunny in ${input.city}`,
});

const final = await client.messages
  .toolRunner({ model: "danaco-sonnet-4-5", max_tokens: 1024, messages: [{ role: "user", content: "Weather in Paris?" }], tools: [weather] })
  .runToCompletion();
```

| Element | Działanie |
|---|---|
| `client.messages.toolRunner(params, options)` | tworzy pętlę nad zasobem wiadomości; `params` to parametry wiadomości z polem `tools` i opcjonalnym `max_iterations` |
| `max_iterations` | największa liczba żądań do modelu; domyślnie 10; pole nie trafia na drut |
| `runToCompletion()` | przechodzi pętlę i zwraca ostatnią odpowiedź modelu |
| `for await (const message of runner)` | zwraca kolejne odpowiedzi modelu; pętlę można przejść jeden raz |
| `runner.messages`, `runner.iterations` | historia rozmowy z wynikami narzędzi oraz liczba wykonanych żądań |
| `options.signal` | przerwanie; sprawdzane przed każdym żądaniem i przekazywane do `run` w `context.signal` |

Pętla kończy się, gdy odpowiedź modelu nie ma powodu zakończenia `tool_use` albo nie zawiera wywołań narzędzi, oraz po
osiągnięciu `max_iterations`. Wywołania jednej odpowiedzi biegną równolegle, a ich wyniki trafiają do jednej wiadomości
użytkownika w kolejności wywołań.

| Sytuacja | Wynik narzędzia przekazany modelowi |
|---|---|
| `run` zwraca tekst albo bloki tekstu i obrazu | `tool_result` z tą treścią |
| `run` zgłasza wyjątek | `tool_result` z treścią komunikatu wyjątku i `is_error: true` |
| brak narzędzia z funkcją `run` o tej nazwie | `tool_result` „No runner for tool <nazwa>.” z `is_error: true` |
| brak pola wymienionego w `input_schema.required` | `tool_result` „Missing required input: <pola>.” z `is_error: true` |

Narzędzie bez funkcji `run`, na przykład narzędzie wykonywane po stronie serwera, trafia na drut jako sama definicja.

## Liczenie tokenów

`client.messages.countTokens(params, options)` wysyła żądanie `POST /v1/messages/count_tokens` z tymi samymi nagłówkami
i tą samą nazwą modelu na drucie co tworzenie wiadomości. Wynik ma postać `{ input_tokens: number }`; odpowiedź bez liczby
`input_tokens` kończy się błędem `COUNT_TOKENS_RESPONSE`. Liczba tokenów zależy od modelu, dlatego `model` musi być tym
samym modelem, który obsłuży żądanie.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
