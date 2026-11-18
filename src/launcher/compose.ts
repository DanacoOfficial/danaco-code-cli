// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Silnik przenośny uruchamia sesję we własnym procesie, dlatego złożenie sesji z profilu zwraca
// środowisko, argumenty, pliki katalogu sesji i listę serwerów aplikacji zamiast wywoływać osobny
// program, jak robił to launcher w Pythonie.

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

interface ComposedSession {
  launch: Launch;
  environment: Record<string, string>;
  arguments: string[];
  files: Record<string, Buffer>;
  notes: string[];
  startDirectory: string;
  applicationServers: string[] | null;
}

/** Plik uruchomienia jest sprawdzany razem z pluginem, bo sumy profilu obejmują pliki pluginu. */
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

// Kolejność kroków jest ta sama co w launcherze, bo pliki sesji zależą od argumentów wywołującego
// i od konfiguracji systemowej warstwy konta.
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
