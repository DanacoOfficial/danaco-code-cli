// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: launcher/start (przygotowanie startu sesji z profilu).
// Odpowiedzialność: moduł przygotowuje start sesji z profilu: wyznacza numer sesji, buduje kontekst
//   sesji, składa jej opis, tworzy katalog wykonawczy, zapisuje pliki katalogu sesji z prawami
//   dostępu ograniczonymi do konta oraz zwraca środowisko, argumenty i katalog startowy, z którymi
//   Code CLI rozpoczyna pracę we własnym procesie zamiast uruchamiać osobny program.
// Zależności: moduł korzysta z modułów arguments, compose, invocation, launch-file, profiles,
//   session oraz session-directory sektora launcher, a także z operacji systemu plików i generatora
//   identyfikatorów biblioteki standardowej.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { newSessionFlags } from "./arguments.ts";
import { composeSession, loadProfile } from "./compose.ts";
import { backgroundEnvironment, invocationKind } from "./invocation.ts";
import { parseInvocation, selectProfile } from "./invocation.ts";
import { MCP_FILE, MODE_OVERLAY, SYSTEM_PROMPT_FILE } from "./launch-file.ts";
import { forbiddenVariables, layoutFor, storeDirectory } from "./profiles.ts";
import { sessionContext } from "./session.ts";
import {
  accountDirectory,
  accountTmpdir,
  createRuntimeDirectory,
  ensureSessionsRoot,
  runtimeDirectory,
} from "./session-directory.ts";

const SESSION_NUMBER = /^[A-Za-z0-9][A-Za-z0-9-]{7,63}$/;
const SESSION_NUMBER_FLAGS = ["--session-id", "--resume", "-r"];

/**
 * Odczytuje numer sesji z argumentów wywołania. Rozgałęzienie sesji zawsze otrzymuje nowy numer,
 * dlatego obecność opcji rozgałęzienia powoduje zwrócenie wartości undefined.
 *
 * @param args Argumenty wywołania Code CLI przeszukiwane pod kątem opcji numeru i wznowienia sesji.
 * @returns Numer sesji spełniający wzorzec poprawności albo wartość undefined przy jego braku.
 */
function sessionNumber(args: readonly string[]): string | undefined {
  if (args.includes("--fork-session")) return undefined;
  for (let index = 0; index < args.length; index++) {
    const token = args[index] ?? "";
    for (const flag of SESSION_NUMBER_FLAGS) {
      let value: string | undefined;
      if (token === flag) value = args[index + 1];
      else if (token.startsWith(flag + "=")) value = token.slice(flag.length + 1);
      else continue;
      if (value === undefined) continue;
      return SESSION_NUMBER.test(value) ? value : undefined;
    }
  }
  return undefined;
}

/** Parametry środowiska hosta przygotowujące start sesji z profilu. */
interface ProfileHost {
  account: string;
  home: string;
  server: string;
  cwd: string;
  term?: string;
  configRoot: string;
  variablesRoot?: string;
  requireRoot?: boolean;
  parentSession?: string;
  store?: string;
}

/** Wynik przygotowania startu sesji: środowisko, argumenty, katalogi oraz notatki złożenia. */
interface ProfileLaunch {
  profile: string;
  environment: Record<string, string>;
  arguments: string[];
  cwd: string;
  runtime: string;
  createdDirectories: string[];
  applicationServers: string[] | null;
  notes: string[];
}

// Code CLI czyta konfigurację systemową, katalog sesji i serwery MCP ze swoich grup zmiennych,
// a nie z flag programu launchera, dlatego profil wskazuje je tymi zmiennymi.
function engineEnvironment(files: Record<string, Buffer>, runtime: string): Record<string, string> {
  const environment: Record<string, string> = {
    DANACO_ENGINE_SESSION_DIR: dirname(runtime),
  };
  const prompt = files[SYSTEM_PROMPT_FILE];
  if (prompt) environment.DANACO_ENGINE_SYSTEM_PROMPT = prompt.toString("utf8");
  if (files[MCP_FILE]) environment.DANACO_PROGRAMS_CONFIG = join(runtime, MCP_FILE);
  return environment;
}

/**
 * Przygotowuje start sesji z profilu: analizuje wywołanie, wybiera profil, buduje kontekst sesji,
 * składa opis sesji, tworzy katalog wykonawczy i zapisuje w nim pliki sesji. Pliki sesji są
 * zapisywane w katalogu wykonawczym z prawami ograniczonymi do konta, ponieważ zawierają ustawienia
 * oraz konfigurację serwerów MCP profilu; poświadczenie bramy pozostaje puste, ponieważ Code CLI
 * uwierzytelnia się własnym rejestrem kont.
 *
 * @param argv Wektor argumentów wywołania przygotowania sesji.
 * @param host Parametry środowiska hosta obejmujące konto, katalog domowy, serwer i katalog roboczy.
 * @returns Opis przygotowanego startu sesji ze środowiskiem, argumentami, katalogami i notatkami.
 * @throws InvocationError oraz LaunchError, gdy wywołanie, profil albo złożenie sesji są
 *   nieprawidłowe; SessionDirectoryError, gdy katalog wykonawczy nie może zostać utworzony.
 * @remarks Funkcja tworzy katalog wykonawczy oraz zapisuje pliki sesji, co stanowi efekt uboczny.
 */
function prepareProfileLaunch(argv: readonly string[], host: ProfileHost): ProfileLaunch {
  const invocation = parseInvocation(argv);
  const profile = selectProfile(invocation, host.account);
  const store = host.store ?? storeDirectory(host.server);
  const layout = layoutFor(store, host.configRoot);
  const launch = loadProfile(store, profile, layout, host.requireRoot ?? true);
  const role = invocation.role ?? "main";
  const newId = randomUUID();
  const naming = launch.mode === MODE_OVERLAY ? newSessionFlags(invocation.arguments, newId) : [];
  const number = sessionNumber([...invocation.arguments, ...naming]) ?? newId;
  const accountDir = accountDirectory(host.home);
  const runtime = runtimeDirectory({
    accountDir,
    number,
    role,
    parent: host.parentSession,
    server: host.server,
  });
  const context = sessionContext(
    {
      sessionId: number,
      sessionDir: runtime,
      account: host.account,
      home: host.home,
      accountDir,
      tmpdir: accountTmpdir(host.server, host.account),
    },
    {
      role,
      ...(host.term !== undefined ? { term: host.term } : {}),
      invocation: invocationKind(invocation),
      pathEntries: [join(runtime, "bin"), "/usr/local/bin", "/usr/bin", "/bin"],
      extraEnvironment:
        role === "background" ? backgroundEnvironment(invocation.backgroundEnv) : {},
      ...(host.parentSession !== undefined ? { parentSession: host.parentSession } : {}),
    },
  );
  const forbidden = forbiddenVariables(host.server, host.variablesRoot);
  const composed = composeSession({
    launch,
    callerArguments: invocation.arguments,
    context,
    server: host.server,
    forbidden,
    cwd: host.cwd,
    newId,
  });
  ensureSessionsRoot(accountDir);
  const created = createRuntimeDirectory(runtime);
  for (const [name, bytes] of Object.entries(composed.files)) {
    writeFileSync(join(runtime, name), bytes, { mode: 0o600 });
  }
  return {
    profile,
    environment: { ...engineEnvironment(composed.files, runtime), ...composed.environment },
    arguments: composed.arguments,
    cwd: composed.startDirectory,
    runtime,
    createdDirectories: created,
    applicationServers: composed.applicationServers,
    notes: composed.notes,
  };
}

export { sessionNumber, prepareProfileLaunch };
export type { ProfileHost, ProfileLaunch };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
