// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: cloud/teleport (sektor cloud Danaco Code).
// Odpowiedzialność: moduł przenosi trwającą sesję z chmury Danaco na urządzenie użytkownika. Moduł
//   pobiera z bramy migawkę sesji (tytuł, model, wiadomości), zapisuje ją w katalogu sesji lokalnych
//   jako rozmowę do wznowienia i zwraca identyfikator sesji lokalnej, którą Code CLI otwiera
//   mechanizmem wznowienia. Sesja bez wskazania identyfikatora jest wybierana z listy sesji konta.
// Zależności: klient bramy, moduł cloud/environments, konfiguracja sesji Code CLI oraz moduły node:fs,
//   node:crypto i node:path.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { EnvSource } from "../config/env.ts";
import { readEngineKeys } from "../engine/keys.ts";
import type { TurnRecord } from "../engine/turns.ts";
import { sessionsRoot } from "../session/store.ts";
import type { CodeApiClient } from "./client.ts";
import type { CloudSession } from "./contract.ts";
import { EnvironmentChoiceError } from "./environments.ts";
import type { ChoiceIo } from "./environments.ts";

/** Interfejs opisuje wynik przeniesienia sesji na urządzenie. */
interface TeleportResult {
  readonly cloudSessionId: string;
  readonly localSessionId: string;
  readonly title: string;
  readonly messageCount: number;
}

/** Interfejs opisuje opcje przeniesienia sesji na urządzenie. */
interface TeleportOptions {
  readonly api: CodeApiClient;
  readonly io: ChoiceIo;
  readonly root: string;
  readonly cwd: string;
  readonly selector?: string;
  readonly signal?: AbortSignal;
}

/** Stała zawiera liczbę sesji pobieranych do wyboru przy przenoszeniu bez wskazanego identyfikatora. */
const PICK_LIMIT = 20;

/** Stała zawiera numer wersji formatu rozmowy zapisywanej do wznowienia. */
const HISTORY_VERSION = 2;

/** Funkcja wyznacza katalog sesji lokalnych dla konfiguracji Code CLI. */
function localSessionsRoot(env: EnvSource): string {
  return sessionsRoot(readEngineKeys(env));
}

/** Funkcja opisuje sesję chmurową w jednym wierszu listy wyboru. */
function describeSession(session: CloudSession, index: number): string {
  const title = session.title === "" ? "(bez tytułu)" : session.title;
  return `${index + 1}. ${title} [${session.status}] ${session.id}`;
}

/** Funkcja wybiera sesję chmurową do przeniesienia: wskazaną identyfikatorem albo z listy konta. */
async function pickSession(options: TeleportOptions): Promise<string> {
  const selector = options.selector?.trim();
  if (selector !== undefined && selector !== "") return selector;
  const list = await options.api.listSessions({ limit: PICK_LIMIT }, options.signal);
  const candidates = list.sessions.filter((session) => session.status !== "archived" && session.status !== "failed");
  if (candidates.length === 0) throw new EnvironmentChoiceError("konto nie ma sesji w chmurze do przeniesienia");
  if (options.io.ask === undefined) throw new EnvironmentChoiceError("wskaż identyfikator sesji, na przykład --teleport <identyfikator>");
  options.io.write(`Sesje w chmurze:\n${candidates.map(describeSession).join("\n")}\n`);
  const answer = (await options.io.ask(`Numer sesji [1-${candidates.length}]: `)).trim();
  const chosen = /^\d+$/.test(answer) ? candidates[Number(answer) - 1] : candidates.find((session) => session.id === answer);
  if (chosen === undefined) throw new EnvironmentChoiceError("nie wybrano sesji do przeniesienia");
  return chosen.id;
}

/** Funkcja zwraca tekst wiadomości użytkownika rozpoczynającej turę albo wartość pustą, gdy wiadomość niesie wyniki narzędzi. */
function turnText(message: { role: string; content: unknown }): string | undefined {
  if (message.role !== "user") return undefined;
  if (typeof message.content === "string") return message.content;
  if (!Array.isArray(message.content)) return undefined;
  const blocks = message.content as { type?: unknown; text?: unknown }[];
  if (blocks.some((block) => block.type === "tool_result")) return undefined;
  return blocks.flatMap((block) => (block.type === "text" && typeof block.text === "string" ? [block.text] : [])).join("\n");
}

/** Funkcja buduje rekordy tur dla wiadomości użytkownika, aby wznowiona sesja znała granice tur przeniesionej rozmowy. */
function turnRecords(messages: readonly { role: string; content: unknown }[], at: number): TurnRecord[] {
  const records: TurnRecord[] = [];
  messages.forEach((message, index) => {
    const text = turnText(message);
    if (text !== undefined) records.push({ number: records.length + 1, message: text, startedAt: at, endedAt: at, index });
  });
  return records;
}

/** Funkcja przenosi sesję z chmury na urządzenie i zwraca identyfikator sesji lokalnej gotowej do wznowienia. */
async function teleportSession(options: TeleportOptions): Promise<TeleportResult> {
  const cloudSessionId = await pickSession(options);
  const snapshot = await options.api.getTeleportSnapshot(cloudSessionId, options.signal);
  const localSessionId = randomUUID();
  const directory = join(options.root, localSessionId);
  mkdirSync(directory, { recursive: true });
  const savedAt = Date.now();
  const history = {
    version: HISTORY_VERSION,
    sessionId: localSessionId,
    ...(snapshot.model === undefined ? {} : { model: snapshot.model }),
    cwd: options.cwd,
    savedAt: new Date(savedAt).toISOString(),
    title: snapshot.title === "" ? `Sesja z chmury ${cloudSessionId}` : snapshot.title,
    messages: snapshot.messages.map((message) => ({ role: message.role, content: message.content })),
    turns: turnRecords(snapshot.messages, savedAt),
  };
  writeFileSync(join(directory, "history.json"), JSON.stringify(history), "utf8");
  return { cloudSessionId, localSessionId, title: history.title, messageCount: history.messages.length };
}

export { localSessionsRoot, teleportSession };
export type { TeleportOptions, TeleportResult };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
