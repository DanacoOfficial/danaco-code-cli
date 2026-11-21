// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: gateway/local/request-info (sektor bramy Danaco Code).
// Odpowiedzialność: moduł odczytuje z treści żądania oraz odpowiedzi dane pomocnicze na potrzeby
//   wpisów dziennika, obejmujące nazwę modelu, parametry żądania oraz opis błędu dostawcy, a także
//   realizuje aliasowanie nazw modeli polegające na zamianie przedrostka nazwy modelu w żądaniu
//   kierowanym do dostawcy oraz jego odwróceniu w odpowiedzi zwracanej do klienta.
// Zależności: procedury `dumpedLength` oraz `formatValue` z modułu formatowania wartości JSON.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { dumpedLength, formatValue } from "./json-format.ts";

function parseBody(body: Uint8Array | string): unknown {
  try {
    const text = typeof body === "string" ? body : new TextDecoder("utf-8", { fatal: true }).decode(body);
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function codePoints(text: string): number {
  return Array.from(text).length;
}

/**
 * Odczytuje nazwę modelu z pola `model` treści żądania na potrzeby wpisu dziennika. Nazwa dłuższa
 * niż osiemdziesiąt punktów kodowych oraz treść pozbawiona poprawnego pola `model` zwracane są jako
 * wartość zastępcza `-`.
 *
 * @param body Treść żądania w postaci tablicy bajtów albo łańcucha znaków.
 * @returns Nazwa modelu albo wartość zastępcza `-`, gdy nazwy nie można ustalić.
 */
function requestModel(body: Uint8Array | string): string {
  const data = parseBody(body);
  const name = isRecord(data) ? data["model"] : undefined;
  return typeof name === "string" && codePoints(name) <= 80 ? name : "-";
}

function toolsCount(tools: unknown): number {
  if (Array.isArray(tools) || typeof tools === "string") return tools.length;
  if (isRecord(tools)) return Object.keys(tools).length;
  return 0;
}

/**
 * Zwraca parametry żądania do wpisu o odrzuceniu, bez treści żądania: `max_tokens`, `thinking`,
 * `stream`, liczbę narzędzi, rozmiar pola `system` i liczbę wiadomości.
 */
function requestShape(body: Uint8Array | string): string {
  const data = parseBody(body);
  if (!isRecord(data)) return "params=?";
  const thinkingRaw = data["thinking"];
  const thinking = isRecord(thinkingRaw) ? thinkingRaw["type"] : thinkingRaw;
  const system = data["system"];
  const messages = data["messages"];
  const systemSize = system === undefined || system === null ? 0 : dumpedLength(system);
  const messageCount = Array.isArray(messages) ? String(messages.length) : "?";
  return (
    `params=[max_tokens=${formatValue(data["max_tokens"])}, thinking=${formatValue(thinking)}, ` +
    `stream=${formatValue(data["stream"])}, tools=${toolsCount(data["tools"])}, ` +
    `system=${systemSize}, messages=${messageCount}]`
  );
}

/** Zastępuje znaki spoza drukowalnego ASCII znakiem `?` i obcina otaczające spacje. */
function cleanAscii(text: string): string {
  let out = "";
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    out += code >= 32 && code < 127 ? char : "?";
  }
  return out.trim();
}

function firstPoints(text: string, limit: number): string {
  return Array.from(text).slice(0, limit).join("");
}

/** Zwraca pola `error.type` (do 40 znaków) i `error.message` (do 200) w drukowalnym ASCII. */
function providerError(body: Uint8Array | string): [type: string, message: string] {
  const data = parseBody(body);
  if (!isRecord(data)) return ["", ""];
  const error = "error" in data ? data["error"] : {};
  if (!isRecord(error)) return ["", ""];
  const kind = "type" in error ? formatValue(error["type"]) : "";
  const message = "message" in error ? formatValue(error["message"]) : "";
  return [cleanAscii(firstPoints(kind, 40)), cleanAscii(firstPoints(message, 200))];
}

/** Zwraca typ i komunikat błędu dostawcy do wpisu dziennika albo pusty tekst. */
function errorBodySummary(body: Uint8Array | string): string {
  const [kind, message] = providerError(body);
  const text = `${kind}: ${message}`.replace(/^[: ]+|[: ]+$/g, "");
  return text ? `, provider error: ${text}` : "";
}

/**
 * Rozstrzyga, czy błąd dostawcy wynika z odmowy na poziomie organizacji. Warunkiem jest typ błędu
 * `permission_error` oraz obecność słowa `organization` w komunikacie, co pozwala odróżnić odmowę
 * konfiguracyjną konta od przejściowego ograniczenia.
 *
 * @param errorType Typ błędu zwrócony przez dostawcę.
 * @param errorMessage Komunikat błędu zwrócony przez dostawcę.
 * @returns Wartość logiczna informująca, czy błąd stanowi odmowę na poziomie organizacji.
 */
function organizationDenial(errorType: string, errorMessage: string): boolean {
  return errorType === "permission_error" && errorMessage.toLowerCase().includes("organization");
}

/**
 * Zwraca treść żądania z przedrostkiem nazwy modelu klienta zamienionym na przedrostek
 * dostawcy; treść bez takiej nazwy wraca bez zmian. Treść jest serializowana ponownie w postaci
 * zwartej (bez spacji).
 */
function aliasRequestModel(body: Uint8Array, clientPrefix: string, upstreamPrefix: string): Uint8Array {
  const data = parseBody(body);
  const model = isRecord(data) ? data["model"] : undefined;
  if (!isRecord(data) || typeof model !== "string" || !model.startsWith(clientPrefix)) return body;
  data["model"] = upstreamPrefix + model.slice(clientPrefix.length);
  return new TextEncoder().encode(JSON.stringify(data));
}

/** Zwraca indeks końca (za cudzysłowem) napisu JSON zaczynającego się w `start`. */
function stringEnd(text: string, start: number): number {
  let index = start + 1;
  while (index < text.length) {
    const char = text[index];
    if (char === "\\") index += 2;
    else if (char === '"') return index + 1;
    else index += 1;
  }
  return -1;
}

function skipSpace(text: string, from: number): number {
  let index = from;
  while (index < text.length && " \t\n\r".includes(text[index] ?? "")) index += 1;
  return index;
}

/**
 * Zwraca treść żądania, w której zmieniono wyłącznie wartość pola `model` na najwyższym poziomie
 * (przedrostek klienta zamieniony na przedrostek dostawcy); wszystkie pozostałe bajty, ich kolejność i
 * odstępy pozostają bez zmian (niezmiennik bajtowy). Treść bez takiego pola wraca bez zmian.
 */
function rewriteModelInPlace(body: Uint8Array, clientPrefix: string, upstreamPrefix: string): Uint8Array {
  if (!clientPrefix) return body;
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(body);
  } catch {
    return body;
  }
  let depth = 0;
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (char === "{" || char === "[") depth += 1;
    else if (char === "}" || char === "]") depth -= 1;
    else if (char === '"') {
      const end = stringEnd(text, index);
      if (end < 0) return body;
      const colon = skipSpace(text, end);
      if (depth === 1 && text[colon] === ":") {
        let key: unknown;
        try {
          key = JSON.parse(text.slice(index, end));
        } catch {
          return body;
        }
        if (key === "model") {
          const valueStart = skipSpace(text, colon + 1);
          if (text[valueStart] !== '"') return body;
          const valueEnd = stringEnd(text, valueStart);
          if (valueEnd < 0) return body;
          let model: unknown;
          try {
            model = JSON.parse(text.slice(valueStart, valueEnd));
          } catch {
            return body;
          }
          if (typeof model !== "string" || !model.startsWith(clientPrefix)) return body;
          const replaced = JSON.stringify(upstreamPrefix + model.slice(clientPrefix.length));
          return new TextEncoder().encode(text.slice(0, valueStart) + replaced + text.slice(valueEnd));
        }
      }
      index = end;
      continue;
    }
    index += 1;
  }
  return body;
}

/** Zwraca wyrażenie rozpoznające nazwę modelu albo identyfikator z przedrostkiem dostawcy. */
function aliasResponsePattern(upstreamPrefix: string): RegExp {
  const prefix = Buffer.from(upstreamPrefix, "utf8")
    .toString("latin1")
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp('("(?:model|id)"[ \\t\\n\\r\\f\\v]*:[ \\t\\n\\r\\f\\v]*")' + prefix, "g");
}

/**
 * Odwraca alias nazwy modelu w treści odpowiedzi, zamieniając przedrostek dostawcy na przedrostek
 * klienta w polach `model` oraz `id`. Operacja przebiega na reprezentacji `latin1`, dzięki czemu
 * zachowuje układ bajtów treści poza dopasowanym przedrostkiem.
 *
 * @param data Treść odpowiedzi w postaci tablicy bajtów.
 * @param pattern Wyrażenie rozpoznające pola z przedrostkiem dostawcy, przygotowane procedurą
 *   `aliasResponsePattern`.
 * @param clientPrefix Przedrostek klienta wstawiany w miejsce przedrostka dostawcy.
 * @returns Treść odpowiedzi z odwróconym aliasem nazwy modelu.
 */
function aliasResponse(data: Uint8Array, pattern: RegExp, clientPrefix: string): Uint8Array {
  const replacement = Buffer.from(clientPrefix, "utf8").toString("latin1");
  const text = Buffer.from(data).toString("latin1");
  return Buffer.from(text.replace(pattern, (_match, head: string) => head + replacement), "latin1");
}

/** Strumień z odwróconym aliasem: SSE liniami, pozostałe odpowiedzi po zebraniu całej treści. */
function aliasResponseStream(
  body: ReadableStream<Uint8Array>,
  upstreamPrefix: string,
  clientPrefix: string,
  lineWise: boolean,
): ReadableStream<Uint8Array> {
  const pattern = aliasResponsePattern(upstreamPrefix);
  let carry = "";
  const convert = (text: string): Uint8Array => aliasResponse(Buffer.from(text, "latin1"), pattern, clientPrefix);
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        carry += Buffer.from(chunk).toString("latin1");
        if (!lineWise) return;
        const cut = carry.lastIndexOf("\n");
        if (cut < 0) return;
        controller.enqueue(convert(carry.slice(0, cut + 1)));
        carry = carry.slice(cut + 1);
      },
      flush(controller) {
        if (carry) controller.enqueue(convert(carry));
      },
    }),
  );
}

export {
  aliasRequestModel,
  aliasResponse,
  aliasResponseStream,
  aliasResponsePattern,
  errorBodySummary,
  organizationDenial,
  providerError,
  requestModel,
  requestShape,
  rewriteModelInPlace,
};

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
