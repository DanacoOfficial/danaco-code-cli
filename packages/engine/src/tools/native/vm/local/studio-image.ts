// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/studio-image.ts
// Responsibility:   Moduł studio-image.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/studio-image — budowa obrazu kontenera sandboxa projektowego.
 *
 * Odpowiedzialność: moduł składa plik budowy obrazu kontenera sandboxa projektowego, obejmujący system bazowy,
 * pakiety z konfiguracji, konto sesji oraz programy, wyznacza znacznik obrazu zależny od treści pliku budowy
 * i buduje obraz, gdy nie jest on jeszcze dostępny.
 *
 * Zależności: moduł korzysta z operacji ścieżek, z modułu kontenerów, z funkcji konfiguracji lokalnej, z modułu
 * hosta sandboxa, z programów sandboxa oraz z konfiguracji sandboxa.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { join } from "node:path";
import { BUILD_STEP, networkRefusal, shortHash } from "./containers.ts";
import { filled } from "./settings.ts";
import { checked, ensureDirectory, runtime, StudioError } from "./studio-host.ts";
import type { StudioRun } from "./studio-host.ts";
import { COMPOSITION_WRAPPER, STUDIO_PROGRAM } from "./studio-program.ts";
import type { StudioSettings } from "./studio-settings.ts";
import { words } from "./studio-settings.ts";

/**
 * Składa instrukcję pliku budowy zapisującą treść do wskazanego pliku w obrazie oraz nadającą mu prawa wykonania.
 *
 * @param path Ścieżka pliku w obrazie.
 * @param content Treść pliku.
 * @returns Instrukcja pliku budowy.
 */
function installFile(path: string, content: string): string {
  return "RUN echo " + Buffer.from(content, "utf8").toString("base64") + " | base64 -d > " + path + " && chmod 0755 " + path;
}

/**
 * Wyprowadza listę katalogów tworzonych w obrazie sandboxa projektowego.
 *
 * @param settings Konfiguracja sandboxa projektowego wskazująca katalogi pracy, projektu i renderowania.
 * @returns Lista katalogów obrazu.
 */
function imageDirectories(settings: StudioSettings): string[] {
  return [
    settings.WORK_DIR, settings.PROJECT_DIR, settings.HOME_DIR, settings.SETTINGS_DIR, settings.EXCHANGE_DIR,
    settings.RENDER_INPUT_DIR, settings.RENDER_OUTPUT_DIR, settings.RENDER_STATE_DIR, settings.RENDER_LOCK_DIR,
  ];
}

/**
 * Składa plik budowy obrazu sandboxa projektowego, obejmujący system bazowy, pakiety z konfiguracji, konto sesji
 * oraz programy sandboxa.
 *
 * @param settings Konfiguracja sandboxa projektowego wskazująca obraz bazowy, pakiety i ścieżki programów.
 * @param uid Identyfikator konta sesji osadzany w obrazie.
 * @param gid Identyfikator grupy konta sesji osadzany w obrazie.
 * @returns Treść pliku budowy obrazu.
 */
function dockerfile(settings: StudioSettings, uid: number, gid: number): string {
  const directories = imageDirectories(settings).join(" ");
  const npm = words(settings.NPM_PACKAGES);
  const lines = [
    "FROM " + settings.BASE_IMAGE,
    "ENV DEBIAN_FRONTEND=noninteractive LANG=" + settings.LANG,
    "RUN " + filled(settings.PACKAGE_INSTALL, { packages: words(settings.PACKAGES).join(" ") }),
    ...(npm.length === 0 ? [] : ["RUN " + filled(settings.NPM_INSTALL, { packages: npm.join(" ") })]),
    "RUN mkdir -p " + directories + " && chmod 1777 " + directories + " && touch " + settings.RENDER_ORDER_FILE,
    ...(uid === 0 ? [] : ["RUN " + filled(settings.USER_SETUP, { uid, gid, home: settings.HOME_DIR })]),
    installFile(settings.PROGRAM_PATH, STUDIO_PROGRAM),
    installFile(settings.COMPOSITION_TOOL_PATH, COMPOSITION_WRAPPER),
  ];
  return lines.join("\n") + "\n";
}

/**
 * Wyznacza znacznik obrazu z nazwy konfiguracji oraz skrótu pliku budowy, dzięki czemu zmiana pakietów albo
 * programu daje nowy obraz.
 *
 * @param settings Konfiguracja sandboxa projektowego wskazująca nazwę obrazu.
 * @returns Znacznik obrazu.
 */
function imageTag(settings: StudioSettings): string {
  return settings.IMAGE + ":" + shortHash(dockerfile(settings, process.getuid?.() ?? 0, process.getgid?.() ?? 0), 12);
}

/**
 * Zapewnia obecność obrazu sandboxa projektowego: zwraca obraz istniejący lokalnie albo buduje go po uzyskaniu
 * uprawnienia dostępu do sieci, przekazując plik budowy na wejście budowy bez kontekstu budowy.
 *
 * @param run Kontekst uruchomienia sandboxa projektowego dostarczający konfigurację, środowisko oraz kanał postępu.
 * @returns Znacznik obrazu sandboxa projektowego.
 * @throws StudioError, gdy dostęp do sieci zostanie odrzucony albo budowa obrazu nie powiedzie się.
 */
async function ensureImage(run: StudioRun): Promise<string> {
  const tag = imageTag(run.settings);
  const present = await runtime(run, ["image", "inspect", "--format", "{{.Id}}", tag]);
  if (present.exitCode === 0) return tag;
  const refused = await networkRefusal(run.local, run.settings.BASE_IMAGE);
  if (refused !== "") throw new StudioError("budowa obrazu sandboxa " + tag + " z sieci (obraz bazowy, pakiety systemu i npm) " + refused);
  const progress = run.local.call.progress;
  progress("budowa obrazu sandboxa " + tag + " (" + run.local.runtime.kind + ")");
  const context = ensureDirectory(join(run.root, "build"));
  const content = dockerfile(run.settings, process.getuid?.() ?? 0, process.getgid?.() ?? 0);
  await checked(run, ["build", "-t", tag, "-f", "-", context], "budowa obrazu sandboxa " + tag, {
    stdin: content,
    timeoutS: run.settings.BUILD_TIMEOUT_S,
    onLine: (_stream, line) => {
      if (BUILD_STEP.test(line)) progress(line.trim());
    },
  });
  return tag;
}

export { dockerfile, imageTag, ensureImage, imageDirectories };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
