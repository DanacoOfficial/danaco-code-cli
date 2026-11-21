// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: wbudowane połączenie z serwerem MCP programów Danaco.
// Odpowiedzialność: moduł ustala, czy i jak Code CLI łączy się z serwerem MCP Danaco, przez który model
// w każdej instalacji korzysta z programów specjalistycznych Danaco. Wynik ustalenia jest planem: serwer
// gotowy do połączenia wraz ze specyfikacją transportu i poświadczeniem, serwer pominięty z powodu
// polityki albo serwer niedostępny wraz z komunikatem o przyczynie. Pusty adres punktu dostępu jest
// stanem „do dokończenia” i nie blokuje uruchomienia sesji. Moduł udostępnia także podmianę narzędzia
// ProgramsRun na wariant przekazujący pliki między maszyną użytkownika a serwerem oraz opis błędów
// połączenia z uwzględnieniem odrzuconego poświadczenia.
// Zależności: moduł korzysta z ustawień grupy PROGRAMS, z poświadczenia użytkownika Danaco, z klienta
// przekazywania plików i z wariantu ProgramsRun z plikami.

import type { EnvSource } from "../config/index.ts";
import type { ToolDefinition } from "../tools/tool.ts";
import { MISSING_CREDENTIAL_MESSAGE } from "./danaco-credential.ts";
import type { CredentialResolver, DanacoCredential } from "./danaco-credential.ts";
import { runWithFiles } from "./danaco-run.ts";
import type { ServerCall } from "./danaco-run.ts";
import { createTransferClient } from "./danaco-transfer.ts";
import type { TransferFetch } from "./danaco-transfer.ts";
import { readProgramsMcp } from "./mcp-keys.ts";
import type { NetworkTransportSpec, TransportError } from "./transport-types.ts";

/** Nazwa wbudowanego serwera; z niej powstaje przedrostek nazw jego narzędzi mcp__Danaco__. */
const DANACO_SERVER_NAME = "Danaco";

/** Ta stała zawiera nazwę zmiennej konfiguracji z adresem punktu dostępu do programów Danaco przez MCP. */
const DANACO_MCP_URL_VARIABLE = "DANACO_PROGRAMS_DANACO_MCP_URL";

/** Komunikat startowy o braku punktu dostępu; stan „do dokończenia” nie blokuje sesji. */
const DANACO_MCP_URL_MISSING = `brak punktu dostępu do programów Danaco przez MCP (do dokończenia): brakujący parametr ${DANACO_MCP_URL_VARIABLE}`;

/** Nazwa narzędzia serwera, które uruchamia programy i wymaga przekazywania plików. */
const RUN_TOOL = "ProgramsRun";

/** Ta lista wylicza rodzaje transportu dopuszczone dla wbudowanego serwera. */
const TRANSPORTS: readonly string[] = ["streamable-http", "sse"];

/** Te opcje wskazują źródło poświadczenia oraz funkcję pobierania plików, którą podmieniają testy. */
interface DanacoServerOptions {
  credential?: CredentialResolver;
  transferFetch?: TransferFetch;
}

/**
 * Plan wbudowanego serwera: `ready` niesie specyfikację transportu, adres przekazywania plików i
 * poświadczenie, `skipped` oznacza pominięcie z powodu polityki serwerów, a `unavailable` niesie
 * komunikat o przyczynie braku połączenia oraz informację, czy brak dotyczy adresu punktu dostępu.
 */
type DanacoPlan =
  | { status: "ready"; spec: NetworkTransportSpec; filesUrl: string; credential: DanacoCredential }
  | { status: "skipped" }
  | { status: "unavailable"; message: string; missingUrl: boolean };

function skippedByPolicy(env: EnvSource): boolean {
  const settings = readProgramsMcp(env);
  if (settings.DENIED_SERVERS.includes(DANACO_SERVER_NAME)) return true;
  return settings.ALLOWED_SERVERS.length > 0 && !settings.ALLOWED_SERVERS.includes(DANACO_SERVER_NAME);
}

/**
 * Ustala plan wbudowanego serwera programów Danaco na podstawie konfiguracji i poświadczenia
 * użytkownika. Rozstrzygnięcia następują w kolejności: polityka serwerów, adres punktu dostępu, rodzaj
 * transportu, poświadczenie użytkownika.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @param resolveCredential Funkcja zwracająca poświadczenie użytkownika Danaco albo wartość null.
 * @returns Plan wbudowanego serwera.
 */
async function planDanacoServer(env: EnvSource, resolveCredential: CredentialResolver): Promise<DanacoPlan> {
  if (skippedByPolicy(env)) return { status: "skipped" };
  const settings = readProgramsMcp(env);
  const url = (settings.DANACO_MCP_URL ?? "").trim();
  if (url === "") return { status: "unavailable", message: DANACO_MCP_URL_MISSING, missingUrl: true };
  const transport = settings.DANACO_MCP_TRANSPORT.trim().toLowerCase();
  if (!TRANSPORTS.includes(transport)) {
    return { status: "unavailable", message: `nieobsługiwany rodzaj transportu serwera programów Danaco: ${settings.DANACO_MCP_TRANSPORT} (dozwolone: ${TRANSPORTS.join(", ")})`, missingUrl: false };
  }
  let credential: DanacoCredential | null;
  try {
    credential = await resolveCredential();
  } catch (error) {
    return { status: "unavailable", message: `poświadczenie użytkownika Danaco jest niepoprawne: ${error instanceof Error ? error.message : String(error)}`, missingUrl: false };
  }
  if (credential === null) return { status: "unavailable", message: MISSING_CREDENTIAL_MESSAGE, missingUrl: false };
  return { status: "ready", spec: { kind: transport as NetworkTransportSpec["kind"], url }, filesUrl: `${url.replace(/\/+$/, "")}/files`, credential };
}

/**
 * Opisuje niepowodzenie połączenia z serwerem programów Danaco. Odrzucone poświadczenie dostaje
 * komunikat z poleceniem sprawdzenia klucza dostępu, pozostałe błędy zachowują komunikat transportu.
 *
 * @param error Błąd transportu.
 * @returns Komunikat dla użytkownika.
 */
function describeDanacoFailure(error: TransportError): string {
  if (error.code === "unauthorized" || error.httpStatus === 401 || error.httpStatus === 403) {
    return "serwer programów Danaco odrzucił poświadczenie użytkownika: sprawdź klucz dostępu poleceniem `danaco-code access-key status` albo zaloguj się ponownie poleceniem `danaco-code access-key set`";
  }
  return error.message;
}

/**
 * Podmienia narzędzie ProgramsRun na wariant przekazujący pliki między maszyną użytkownika a serwerem;
 * pozostałe narzędzia przechodzą bez zmian.
 *
 * @param tool Narzędzie zbudowane z opisu serwera.
 * @param plan Plan gotowego serwera z adresem przekazywania plików i poświadczeniem.
 * @param call Funkcja wywołująca narzędzie na serwerze.
 * @param options Opcje wbudowanego serwera.
 * @returns Narzędzie bez zmian albo wariant ProgramsRun z przekazywaniem plików.
 */
function decorateDanacoTool(tool: ToolDefinition, plan: Extract<DanacoPlan, { status: "ready" }>, call: (name: string, input: Record<string, unknown>, signal: AbortSignal) => ReturnType<ServerCall>, options: DanacoServerOptions): ToolDefinition {
  if (tool.name !== `mcp__${DANACO_SERVER_NAME}__${RUN_TOOL}`) return tool;
  const client = createTransferClient(plan.filesUrl, plan.credential, options.transferFetch);
  return {
    ...tool,
    run: (input, context) => runWithFiles(input, context, client, (args, signal) => call(RUN_TOOL, args, signal)),
  };
}

export { DANACO_MCP_URL_MISSING, DANACO_MCP_URL_VARIABLE, DANACO_SERVER_NAME, RUN_TOOL, decorateDanacoTool, describeDanacoFailure, planDanacoServer };
export type { DanacoPlan, DanacoServerOptions };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
