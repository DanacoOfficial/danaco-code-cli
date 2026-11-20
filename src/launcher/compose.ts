// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: launcher/compose (złożenie sesji z profilu uruchomienia).
// Odpowiedzialność: moduł wczytuje i waliduje profil uruchomienia wraz z jego pluginem oraz składa
//   z niego pełny opis sesji: środowisko, argumenty Code CLI, pliki katalogu sesji, notatki
//   przebiegu złożenia, katalog startowy i wykaz serwerów aplikacji, ponieważ Code CLI uruchamia
//   sesję we własnym procesie zamiast wywoływać osobny program.
// Zależności: moduł korzysta z modułów arguments, launch-file, profiles, session oraz keys sektora
//   launcher, a także z funkcji łączenia ścieżek biblioteki standardowej.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { join } from "node:path";
import { buildArguments, relayServers } from "./arguments.ts";
import { readLaunchFile, readPluginDirectory, renderHint, validateLaunch } from "./launch-file.ts";
import { PLUGIN_DIRECTORY } from "./launch-file.ts";
import type { Launch } from "./launch-file.ts";
import { launchPath } from "./profiles.ts";
import type { ProfileLayout } from "./profiles.ts";
import {
  LauncherError,
  buildEnvironment,
  materializedFiles,
  resolveSystemPrompt,
} from "./session.ts";
import type { SessionContext } from "./session.ts";
import type { LauncherConfig } from "./keys.ts";
import { readLauncherConfig } from "./keys.ts";

/** Pełny opis sesji złożony z profilu uruchomienia na potrzeby startu Code CLI we własnym procesie. */
interface ComposedSession {
  launch: Launch;
  environment: Record<string, string>;
  arguments: string[];
  files: Record<string, Buffer>;
  notes: string[];
  startDirectory: string;
  applicationServers: string[] | null;
}

/**
 * Wczytuje i waliduje profil uruchomienia wraz z jego pluginem, ponieważ sumy kontrolne profilu
 * obejmują także pliki pluginu.
 *
 * @param store Katalog magazynu konfiguracji sesji, w którym umieszczone są profile.
 * @param profile Identyfikator profilu w postaci `<projekt>/<profil>`.
 * @param layout Układ katalogów profili rozstrzygający sposób odnalezienia pliku uruchomienia.
 * @param requireRoot Wymóg, aby plik uruchomienia należał do konta administracyjnego i miał prawa 0600.
 * @returns Zwalidowany opis uruchomienia profilu.
 * @throws LaunchError, gdy plik uruchomienia nie istnieje, nie spełnia wymagań praw albo nie
 *   przechodzi walidacji schematu i reguł profilu.
 */
function loadProfile(
  store: string,
  profile: string,
  layout: ProfileLayout,
  requireRoot = true,
): Launch {
  const path = launchPath(store, profile, layout);
  const launch = readLaunchFile(path, requireRoot);
  const plugin = readPluginDirectory(join(path, "..", PLUGIN_DIRECTORY));
  return validateLaunch(launch, profile, { pluginFiles: plugin });
}

/** Dane wejściowe złożenia sesji: profil, argumenty wywołującego, kontekst sesji i parametry serwera. */
interface ComposeInput {
  launch: Launch;
  callerArguments: readonly string[];
  context: SessionContext;
  server: string;
  forbidden: ReadonlySet<string>;
  cwd: string;
  newId: string;
  config?: LauncherConfig;
}

/**
 * Składa pełny opis sesji z profilu uruchomienia i argumentów wywołującego. Kolejność kroków wynika
 * z zależności: pliki katalogu sesji zależą od argumentów wywołującego oraz od konfiguracji
 * systemowej warstwy konta, dlatego środowisko i argumenty są wyznaczane przed plikami.
 *
 * @param input Dane wejściowe złożenia sesji obejmujące profil, argumenty i kontekst sesji.
 * @returns Pełny opis sesji ze środowiskiem, argumentami, plikami, notatkami, katalogiem startowym
 *   oraz wykazem serwerów aplikacji.
 * @throws LaunchError, gdy złożenie środowiska, argumentów albo konfiguracji systemowej napotka
 *   naruszenie reguł profilu.
 */
function composeSession(input: ComposeInput): ComposedSession {
  const config = input.config ?? readLauncherConfig({});
  const notes: string[] = [];
  const environment = buildEnvironment(input.launch, input.context, input.forbidden, config);
  const [args, callerSettings] = buildArguments(
    input.launch,
    input.callerArguments,
    input.context,
    notes,
    input.newId,
  );
  const launch = resolveSystemPrompt(input.launch, input.server, config);
  const files = materializedFiles(launch, input.context, callerSettings);
  const scope = launch.scope as unknown as { start_directory: string };
  const startDirectory =
    scope.start_directory === "sessions" ? join(input.context.accountDir, "sessions") : input.cwd;
  return {
    launch,
    environment,
    arguments: args,
    files,
    notes,
    startDirectory,
    applicationServers: relayServers(launch, args, input.context),
  };
}

export { LauncherError, renderHint, loadProfile, composeSession };
export type { ComposedSession, ComposeInput };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
